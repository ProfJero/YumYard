// js/sms-defaults.js — default SMS notification settings.
// Shared by the dashboard (SMS Center) and the server (functions/_lib/settings.js) so they never drift apart.

export const NOTIFY_DEFAULTS = {
  orderPlaced: true,
  accepted: true,
  preparing: false,
  ready: true,
  out_for_delivery: true,
  completed: true,
  cancelled: true,
  rejected: true,
  adminNewOrder: true,
  serviceRequest: true,
  serviceStatus: true,
  saleReceipt: false,
};

export const TEMPLATE_DEFAULTS = {
  orderPlaced: 'Hi {first_name}, we received your Yum Yard order {order_code} ({total}). We will confirm shortly. Track: {track_url}',
  accepted: 'Hi {first_name}, your order {order_code} has been accepted and will be ready in about {eta} mins.',
  preparing: 'Hi {first_name}, your order {order_code} is being prepared.',
  ready: 'Hi {first_name}, your order {order_code} is ready{ready_suffix}.',
  out_for_delivery: 'Hi {first_name}, your order {order_code} is on the way!',
  completed: 'Thank you {first_name}! Order {order_code} is complete. Enjoy your meal from Yum Yard.',
  cancelled: 'Hi {first_name}, your order {order_code} has been cancelled. {reason}',
  rejected: 'Sorry {first_name}, we could not accept order {order_code}. {reason}',
  adminNewOrder: 'New online order {order_code}: {item_count} item(s), {total}, {fulfillment}. Customer {customer_phone}.',
  serviceReceived: 'Hi {first_name}, we received your {service} request ({request_code}) for {date}. We will contact you soon.',
  serviceConfirmed: 'Hi {first_name}, your {service} for {date} {time} is confirmed. Ref {request_code}. See you at Yum Yard!',
  serviceDeclined: 'Hi {first_name}, sorry, we cannot take your {service} request {request_code}. {reason}',
  saleReceipt: 'Thank you for buying from Yum Yard! Receipt {receipt_no}: {total} paid by {payment_method}. {date}',
};

/** Human labels + which placeholders each template can use (for the editor). */
export const TEMPLATE_META = {
  orderPlaced: { label: 'Order received (to customer)', notify: 'orderPlaced', vars: ['first_name', 'name', 'order_code', 'total', 'item_count', 'fulfillment', 'track_url'] },
  accepted: { label: 'Order accepted', notify: 'accepted', vars: ['first_name', 'order_code', 'eta', 'total'] },
  preparing: { label: 'Order being prepared', notify: 'preparing', vars: ['first_name', 'order_code'] },
  ready: { label: 'Order ready', notify: 'ready', vars: ['first_name', 'order_code', 'ready_suffix'] },
  out_for_delivery: { label: 'Out for delivery', notify: 'out_for_delivery', vars: ['first_name', 'order_code'] },
  completed: { label: 'Order completed', notify: 'completed', vars: ['first_name', 'order_code', 'total'] },
  cancelled: { label: 'Order cancelled', notify: 'cancelled', vars: ['first_name', 'order_code', 'reason'] },
  rejected: { label: 'Order rejected', notify: 'rejected', vars: ['first_name', 'order_code', 'reason'] },
  adminNewOrder: { label: 'New-order alert (to admins)', notify: 'adminNewOrder', vars: ['order_code', 'item_count', 'total', 'fulfillment', 'customer_phone', 'name'] },
  serviceReceived: { label: 'Booking request received', notify: 'serviceRequest', vars: ['first_name', 'service', 'request_code', 'date', 'time', 'guests'] },
  serviceConfirmed: { label: 'Booking confirmed', notify: 'serviceStatus', vars: ['first_name', 'service', 'request_code', 'date', 'time', 'guests'] },
  serviceDeclined: { label: 'Booking declined', notify: 'serviceStatus', vars: ['first_name', 'service', 'request_code', 'reason'] },
  saleReceipt: { label: 'In-store sale receipt', notify: 'saleReceipt', vars: ['first_name', 'receipt_no', 'total', 'payment_method', 'date', 'item_count'] },
};
