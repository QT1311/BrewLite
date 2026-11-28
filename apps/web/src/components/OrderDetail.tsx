'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ApiError, Order, fetchLoyalty, fetchOrder, formatVND, syncPayment, confirmVnpayReturn } from '@/lib/api';
import { FINAL, PAYABLE, PROGRESS, STATUS_LABEL, describeLine } from '@/lib/orders';
import { useRequireAuth } from '@/lib/useRequireAuth';
import { StatusBadge } from './StatusBadge';

const POLL_MS = 5000;
/** Đơn chưa thanh toán: cứ 3 lần tải (15 giây) hỏi lại cổng thanh toán một lần phòng callback/IPN bị lỡ. */
const SYNC_EVERY = 3;

/** Tham số vnp_* trên URL khi VNPay đưa khách quay về; null nếu không phải lượt quay về từ VNPay. */
function readVnpayParams(): Record<string, string> | null {
  if (typeof window === 'undefined') return null;
  const q = new URLSearchParams(window.location.search);
  if (!q.get('vnp_SecureHash')) return null;
  const out: Record<string, string> = {};
  q.forEach((v, k) => {
    if (k.startsWith('vnp_')) out[k] = v;
  });
  return out;
}

export function OrderDetail({ id }: { id: number }) {
  const { status, token, logout } = useRequireAuth(`/orders/${id}`);
  const [order, setOrder] = useState<Order | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [earned, setEarned] = useState<number | null>(null);

  // Theo dõi đơn (UC9): tải lại định kỳ cho tới khi đơn kết thúc.
  useEffect(() => {
    if (status !== 'authed' || !token) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    let tick = 0;
    // Khách vừa quay về từ VNPay: URL mang các tham số vnp_* có chữ ký → gửi cho máy chủ chốt kết quả (không chờ IPN).
    let vnpayParams = readVnpayParams();
    const load = async () => {
      try {
        if (vnpayParams) {
          await confirmVnpayReturn(token, vnpayParams).catch(() => null);
          window.history.replaceState(null, '', window.location.pathname);
          vnpayParams = null;
        }
        let o = await fetchOrder(token, id);
        if (PAYABLE.includes(o.status) && tick++ % SYNC_EVERY === 0) {
          // Khách vừa trả ở cổng ngoài nhưng callback chưa tới (hoặc chạy local không có địa chỉ công khai): chốt bằng truy vấn.
          const r = await syncPayment(token, id).catch(() => null);
          if (r?.status === 'SUCCEEDED') o = await fetchOrder(token, id);
        }
        if (stopped) return;
        setOrder(o);
        setError(null);
        if (!FINAL.includes(o.status)) timer = setTimeout(load, POLL_MS);
      } catch (err) {
        if (stopped) return;
        if (err instanceof ApiError && err.status === 401) return logout();
        setError(err instanceof Error ? err.message : 'Không tải được đơn hàng');
      }
    };
    load();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [status, token, id, logout]);

  // Điểm thưởng của đơn này (FR-18): lấy từ sổ điểm khi đơn đã được thanh toán.
  const paid = !!order && PROGRESS.includes(order.status);
  const orderId = order?.id;
  useEffect(() => {
    if (!paid || !token || orderId === undefined) return;
    let stopped = false;
    fetchLoyalty(token)
      .then((s) => !stopped && setEarned(s.transactions.find((t) => t.orderId === orderId && t.type === 'EARN')?.points ?? 0))
      .catch(() => !stopped && setEarned(0));
    return () => {
      stopped = true;
    };
  }, [paid, token, orderId]);

  if (error && !order) {
    return (
      <div className="state-box" role="alert">
        <h2>Không tải được đơn hàng</h2>
        <p>{error}</p>
        <Link href="/orders" className="btn">Lịch sử đơn</Link>
      </div>
    );
  }
  if (!order) return <div className="detail skeleton" role="status" aria-label="Đang tải đơn hàng" />;

  const step = PROGRESS.indexOf(order.status);
  const success = step >= 0;

  return (
    <div className="order-detail">
      {success && (
        <div className="success-hero">
          <div className="check" aria-hidden="true">✓</div>
          <h1>Đặt hàng thành công</h1>
          <p className="order-code-label">Mã đơn của bạn</p>
          <strong className="order-code" data-testid="order-code">#{order.id}</strong>
          <p>Đọc mã này ở quầy khi đồ uống sẵn sàng.</p>
        </div>
      )}
      <div className="panel">
        <div className="panel-head">
          <h2>Đơn #{order.id}</h2>
          <StatusBadge status={order.status} />
        </div>
        {success && (
          <ol className="steps" aria-label="Tiến độ đơn hàng">
            {PROGRESS.map((s, i) => (
              <li key={s} className={i <= step ? 'done' : ''}>{STATUS_LABEL[s]}</li>
            ))}
          </ol>
        )}
        <ul className="lines">
          {order.items.map((it) => (
            <li key={it.id}>
              <span>
                {it.name} × {it.quantity}
                <small>{describeLine(it.size, it.toppings)}</small>
              </span>
              <span>{formatVND(it.unitPrice * it.quantity)}</span>
            </li>
          ))}
        </ul>
        {(order.discountAmount > 0 || order.pointsDiscount > 0) && (
          <>
            <div className="sum-row sum-sub"><span>Tạm tính</span><span>{formatVND(order.total + order.discountAmount + order.pointsDiscount)}</span></div>
            {order.discountAmount > 0 && (
              <div className="sum-row sum-sub">
                <span>Giảm giá{order.promotionCode ? ` (${order.promotionCode})` : ''}</span>
                <span data-testid="order-discount">−{formatVND(order.discountAmount)}</span>
              </div>
            )}
            {order.pointsDiscount > 0 && (
              <div className="sum-row sum-sub">
                <span>Điểm thưởng đã dùng ({order.pointsRedeemed} điểm)</span>
                <span data-testid="order-points-discount">−{formatVND(order.pointsDiscount)}</span>
              </div>
            )}
          </>
        )}
        <div className="sum-row"><span>Tổng</span><strong>{formatVND(order.total)}</strong></div>
        {earned !== null && earned > 0 && (
          <p className="points-earned" data-testid="points-earned">Bạn nhận được +{earned} điểm thưởng</p>
        )}
        <p className="muted small">Đặt lúc {new Date(order.createdAt).toLocaleString('vi-VN')}</p>
        {PAYABLE.includes(order.status) && (
          <Link href={`/checkout/${order.id}`} className="btn btn-lg full">Thanh toán đơn này</Link>
        )}
      </div>
      <div className="row-links">
        <Link href="/thuc-don">← Tiếp tục chọn món</Link>
        <Link href="/orders">Lịch sử đơn hàng</Link>
      </div>
    </div>
  );
}
