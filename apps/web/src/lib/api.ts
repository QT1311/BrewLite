export interface Product {
  id: number;
  name: string;
  description: string;
  price: number;
  imageUrl: string | null;
  category: string;
  stock: number;
  /** Giá theo size; null/undefined = món chỉ có 1 cỡ (giá cố định = price). */
  sizePrices?: Record<string, number> | null;
  allowToppings?: boolean;
}

export const CATEGORY_ORDER = ['ca-phe', 'tra', 'matcha', 'da-xay', 'khac', 'banh'];
export const CATEGORY_LABELS: Record<string, string> = {
  'ca-phe': 'Cà phê',
  tra: 'Trà',
  matcha: 'Matcha',
  'da-xay': 'Đá xay',
  khac: 'Thức uống khác',
  banh: 'Bánh',
};

/** Giá hiển thị trên thẻ: giá của size nhỏ nhất (price đã là giá thấp nhất). */
export function priceLabel(p: Pick<Product, 'price'>): string {
  return formatVND(p.price);
}

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001';

export async function fetchProducts(signal?: AbortSignal): Promise<Product[]> {
  const res = await fetch(`${API_URL}/products`, { signal });
  if (!res.ok) throw new Error(`Máy chủ trả về lỗi ${res.status}`);
  return (await res.json()) as Product[];
}

export async function fetchProduct(id: number, signal?: AbortSignal): Promise<Product> {
  const res = await fetch(`${API_URL}/products/${id}`, { signal });
  if (res.status === 404) throw new Error('NOT_FOUND');
  if (!res.ok) throw new Error(`Máy chủ trả về lỗi ${res.status}`);
  return (await res.json()) as Product;
}

export function formatVND(amount: number): string {
  return new Intl.NumberFormat('vi-VN').format(amount) + 'đ';
}

export type UserRole = 'customer' | 'staff' | 'admin';

export interface AuthUser {
  id: number;
  email: string;
  name: string;
  role: UserRole;
}

/** Trang chủ theo vai trò sau khi đăng nhập. */
export function roleHome(role: UserRole): string {
  return role === 'admin' ? '/admin' : role === 'staff' ? '/staff' : '/thuc-don';
}

export interface AuthResult {
  accessToken: string;
  user: AuthUser;
}

export class ApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

async function authRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, init);
  } catch {
    throw new ApiError('Không kết nối được máy chủ', 0);
  }
  if (!res.ok) {
    let message = `Máy chủ trả về lỗi ${res.status}`;
    try {
      const body = (await res.json()) as { message?: string | string[] };
      if (Array.isArray(body.message)) message = body.message[0];
      else if (body.message) message = body.message;
    } catch {
      /* giữ message mặc định */
    }
    throw new ApiError(message, res.status);
  }
  return (await res.json()) as T;
}

const json = { 'Content-Type': 'application/json' };

export const registerUser = (data: { email: string; name: string; password: string }) =>
  authRequest<AuthResult>('/auth/register', { method: 'POST', headers: json, body: JSON.stringify(data) });

export const loginUser = (data: { email: string; password: string }) =>
  authRequest<AuthResult>('/auth/login', { method: 'POST', headers: json, body: JSON.stringify(data) });

export const fetchMe = (token: string) =>
  authRequest<AuthUser>('/auth/me', { headers: { Authorization: `Bearer ${token}` } });

// ===== Đơn hàng & thanh toán =====
export type OrderStatus =
  | 'PENDING' | 'PAID' | 'PAYMENT_FAILED' | 'PREPARING' | 'READY' | 'COMPLETED' | 'CANCELLED';

export interface OrderLine {
  id: number;
  productId: number;
  name: string;
  size: string | null;
  toppings: string[];
  unitPrice: number;
  quantity: number;
}

export interface Order {
  id: number;
  status: OrderStatus;
  total: number;
  items: OrderLine[];
  /** Mã khuyến mãi đang áp (null nếu không có) và số tiền đã giảm; tạm tính = total + discountAmount. */
  promotionCode: string | null;
  discountAmount: number;
  /** Điểm thưởng đang dùng cho đơn (1 điểm = 100đ) và số tiền tương ứng. */
  pointsRedeemed: number;
  pointsDiscount: number;
  createdAt: string;
  updatedAt: string;
}

export type PaymentMethod = 'EWALLET' | 'CARD' | 'ZALOPAY' | 'VNPAY';

export interface PaymentResult {
  paymentId: number;
  orderId: number;
  /** PENDING: đã tạo giao dịch bên cổng ngoài (ZaloPay, VNPay), đang chờ khách trả ở trang của cổng. */
  status: 'SUCCEEDED' | 'FAILED' | 'PENDING';
  orderStatus: OrderStatus;
  amount: number;
  failureReason: string | null;
  /** Trang thanh toán của cổng ngoài để chuyển khách sang (chỉ có khi status = PENDING). */
  paymentUrl?: string | null;
  /** Điểm thưởng vừa được cộng cho lần thanh toán này. */
  pointsEarned: number;
}

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

export const createOrder = (
  token: string,
  items: { productId: number; size: string | null; toppings: string[]; quantity: number }[],
) =>
  authRequest<Order>('/orders', {
    method: 'POST',
    headers: { ...json, ...bearer(token) },
    body: JSON.stringify({ items }),
  });

export const fetchOrder = (token: string, id: number) => authRequest<Order>(`/orders/${id}`, { headers: bearer(token) });

export const applyPromotion = (token: string, id: number, code: string) =>
  authRequest<Order>(`/orders/${id}/promotion`, {
    method: 'POST',
    headers: { ...json, ...bearer(token) },
    body: JSON.stringify({ code }),
  });

export const removePromotion = (token: string, id: number) =>
  authRequest<Order>(`/orders/${id}/promotion`, { method: 'DELETE', headers: bearer(token) });

/** Quy tắc đổi điểm (khớp API): 1 điểm = 100đ; cần tối thiểu 100 điểm (10.000đ). */
export const VND_PER_REDEEM_POINT = 100;
export const MIN_REDEEM_POINTS = 100;

export const redeemPoints = (token: string, id: number) =>
  authRequest<Order>(`/orders/${id}/points`, { method: 'POST', headers: bearer(token) });

export const removePoints = (token: string, id: number) =>
  authRequest<Order>(`/orders/${id}/points`, { method: 'DELETE', headers: bearer(token) });

export interface LoyaltySummary {
  points: number;
  transactions: Array<{ id: number; orderId: number; points: number; type: 'EARN' | 'REDEEM' | 'REFUND'; createdAt: string }>;
}

export const fetchLoyalty = (token: string) => authRequest<LoyaltySummary>('/loyalty/me', { headers: bearer(token) });

export const fetchMyOrders = (token: string) => authRequest<Order[]>('/orders/me', { headers: bearer(token) });

export const cancelOrder = (token: string, id: number) =>
  authRequest<Order>(`/orders/${id}/cancel`, { method: 'POST', headers: bearer(token) });

export const payOrder = (
  token: string,
  idempotencyKey: string,
  body: { orderId: number; method: PaymentMethod; simulateFailure?: boolean },
) =>
  authRequest<PaymentResult>('/payments', {
    method: 'POST',
    headers: { ...json, ...bearer(token), 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify(body),
  });

/** Cổng thanh toán đang bật trên máy chủ (ZaloPay, VNPay chỉ bật khi đã cấu hình). Công khai, không cần đăng nhập. */
export const fetchPaymentMethods = () => authRequest<{ zalopay: boolean; vnpay?: boolean }>('/payments/methods');

/** Hỏi lại kết quả thanh toán qua cổng ngoài khi khách quay về mà callback chưa tới. `NONE`: đơn chưa thanh toán qua cổng ngoài. */
export const syncPayment = (token: string, orderId: number) =>
  authRequest<PaymentResult | { status: 'NONE' }>('/payments/sync', {
    method: 'POST',
    headers: { ...json, ...bearer(token) },
    body: JSON.stringify({ orderId }),
  });

/** Khách quay về từ VNPay: gửi nguyên các tham số vnp_* trên URL để máy chủ kiểm tra chữ ký và chốt kết quả. */
export const confirmVnpayReturn = (token: string, params: Record<string, string>) =>
  authRequest<PaymentResult>('/payments/vnpay/return', {
    method: 'POST',
    headers: { ...json, ...bearer(token) },
    body: JSON.stringify({ params }),
  });

// ===== Nhân viên quầy =====
export interface StaffOrder {
  id: number;
  status: OrderStatus;
  total: number;
  createdAt: string;
  updatedAt: string;
  customerName: string;
  customerEmail?: string;
  items: Array<{ id: number; name: string; size: string | null; toppings: string[]; unitPrice: number; quantity: number }>;
}

export type StaffAction = 'PREPARING' | 'READY' | 'COMPLETED';

export const fetchStaffQueue = (token: string) => authRequest<StaffOrder[]>('/staff/orders', { headers: bearer(token) });

export const advanceOrderStatus = (token: string, id: number, status: StaffAction) =>
  authRequest<Order>(`/orders/${id}/status`, {
    method: 'PATCH',
    headers: { ...json, ...bearer(token) },
    body: JSON.stringify({ status }),
  });

// ===== Quản trị =====
export interface RevenueReport {
  days: number;
  totalRevenue: number;
  orderCount: number;
  averageOrder: number;
  today: { revenue: number; orders: number };
  byDay: Array<{ date: string; revenue: number; orders: number }>;
  topProducts: Array<{ name: string; quantity: number; revenue: number }>;
  ordersByStatus: Record<string, number>;
}

export interface AdminProduct extends Product {
  isActive: boolean;
}

export interface StaffAccount {
  id: number;
  email: string;
  name: string;
  isActive: boolean;
  createdAt: string;
}

export const fetchRevenue = (token: string, days: number) =>
  authRequest<RevenueReport>(`/admin/stats/revenue?days=${days}`, { headers: bearer(token) });

export const fetchAdminOrders = (token: string, status?: OrderStatus) =>
  authRequest<StaffOrder[]>(`/admin/orders${status ? `?status=${status}` : ''}`, { headers: bearer(token) });

export const fetchAdminProducts = (token: string) =>
  authRequest<AdminProduct[]>('/admin/products', { headers: bearer(token) });

export const updateAdminProduct = (token: string, id: number, body: { stock?: number; isActive?: boolean }) =>
  authRequest<AdminProduct>(`/admin/products/${id}`, {
    method: 'PATCH',
    headers: { ...json, ...bearer(token) },
    body: JSON.stringify(body),
  });

export const fetchStaffAccounts = (token: string) => authRequest<StaffAccount[]>('/admin/staff', { headers: bearer(token) });

export const createStaffAccount = (token: string, body: { name: string; email: string; password: string }) =>
  authRequest<StaffAccount>('/admin/staff', { method: 'POST', headers: { ...json, ...bearer(token) }, body: JSON.stringify(body) });

export const setStaffActive = (token: string, id: number, isActive: boolean) =>
  authRequest<StaffAccount>(`/admin/staff/${id}`, {
    method: 'PATCH',
    headers: { ...json, ...bearer(token) },
    body: JSON.stringify({ isActive }),
  });

export interface AdminPromotion {
  id: number;
  code: string;
  description: string;
  discountType: 'PERCENT' | 'FIXED';
  value: number;
  minOrderTotal: number;
  maxDiscount: number | null;
  maxUses: number | null;
  usedCount: number;
  expiresAt: string | null;
  isActive: boolean;
  createdAt: string;
}

export interface NewPromotion {
  code: string;
  description?: string;
  discountType: 'PERCENT' | 'FIXED';
  value: number;
  minOrderTotal?: number;
  maxDiscount?: number;
  maxUses?: number;
  expiresAt?: string;
}

export const fetchAdminPromotions = (token: string) =>
  authRequest<AdminPromotion[]>('/admin/promotions', { headers: bearer(token) });

export const createAdminPromotion = (token: string, body: NewPromotion) =>
  authRequest<AdminPromotion>('/admin/promotions', { method: 'POST', headers: { ...json, ...bearer(token) }, body: JSON.stringify(body) });

export const updateAdminPromotion = (token: string, id: number, body: { isActive?: boolean }) =>
  authRequest<AdminPromotion>(`/admin/promotions/${id}`, {
    method: 'PATCH',
    headers: { ...json, ...bearer(token) },
    body: JSON.stringify(body),
  });
