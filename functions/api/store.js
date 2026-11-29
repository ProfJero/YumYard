// GET /api/store — public store info + orderable menu for the customer portal
import { handler, json } from '../_lib/http.js';
import { Firestore } from '../_lib/firestore.js';
import { loadOrdering, isOpenNow } from '../_lib/settings.js';
import { publicMenuItem, isOrderable } from '../_lib/orders.js';

export const onRequestGet = handler(async ({ env }) => {
  const db = new Firestore(env);
  const [cfg, menu] = await Promise.all([loadOrdering(db), db.list('menu', 300)]);
  const items = menu.filter(isOrderable).map(publicMenuItem).sort((a, b) => a.name.localeCompare(b.name));
  const categories = [...new Set(items.map((i) => i.category))].sort();
  return json({
    store: {
      name: cfg.storeName, tagline: cfg.tagline, announcement: cfg.announcement,
      businessPhone: cfg.businessPhone, address: cfg.address,
      enabled: !!cfg.enabled, acceptingOrders: !!cfg.acceptingOrders, isOpen: isOpenNow(cfg),
      openTime: cfg.openTime, closeTime: cfg.closeTime, openDays: cfg.openDays,
      pickupEnabled: !!cfg.pickupEnabled, deliveryEnabled: !!cfg.deliveryEnabled,
      deliveryFee: Number(cfg.deliveryFee) || 0, freeDeliveryOver: Number(cfg.freeDeliveryOver) || 0,
      minOrder: Number(cfg.minOrder) || 0, estimatedMinutes: Number(cfg.estimatedMinutes) || 30,
      paymentMethods: cfg.paymentMethods, momoNumber: cfg.momoNumber, momoName: cfg.momoName,
      maxItemsPerOrder: cfg.maxItemsPerOrder, servicesEnabled: !!cfg.servicesEnabled,
    },
    categories,
    items,
  }, 200, { 'Cache-Control': 'public, max-age=20' });
});
