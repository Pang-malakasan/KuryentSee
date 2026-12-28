import { Router, Request, Response } from "express";
import {
  deletePushSubscription,
  savePushSubscription,
} from "../models/PushSubscription.js";
import { getVapidPublicKey } from "../services/pushService.js";

const router = Router();

// GET /api/push/public-key — key the browser needs for pushManager.subscribe.
router.get("/public-key", async (_req: Request, res: Response) => {
  try {
    const publicKey = await getVapidPublicKey();
    if (!publicKey) {
      res.status(503).json({
        success: false,
        message: "Push is not configured yet. Run `npm run set:vapid` on the server.",
      });
      return;
    }
    res.json({ success: true, publicKey });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message || "Failed to read push key" });
  }
});

// POST /api/push/subscribe — save a browser push subscription with the user's barangay.
router.post("/subscribe", async (req: Request, res: Response) => {
  try {
    const { subscription, location } = req.body || {};
    const endpoint = subscription?.endpoint;
    const p256dh = subscription?.keys?.p256dh;
    const auth = subscription?.keys?.auth;
    const barangay = location?.barangay;

    if (
      typeof endpoint !== "string" ||
      !/^https?:\/\//i.test(endpoint) ||
      typeof p256dh !== "string" ||
      !p256dh ||
      typeof auth !== "string" ||
      !auth ||
      typeof barangay !== "string" ||
      !barangay.trim()
    ) {
      res.status(400).json({
        success: false,
        message: "subscription (endpoint and keys) and location.barangay are required.",
      });
      return;
    }

    await savePushSubscription({
      endpoint,
      p256dh,
      auth,
      barangay,
      barangayId: typeof location?.barangayId === "string" ? location.barangayId : undefined,
      city: typeof location?.city === "string" ? location.city : undefined,
      province: typeof location?.province === "string" ? location.province : undefined,
    });

    res.json({ success: true, message: "Subscription saved." });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message || "Failed to save subscription" });
  }
});

// POST /api/push/unsubscribe — remove a browser push subscription.
router.post("/unsubscribe", async (req: Request, res: Response) => {
  try {
    const endpoint = req.body?.endpoint;
    if (typeof endpoint !== "string" || !endpoint) {
      res.status(400).json({ success: false, message: "endpoint is required." });
      return;
    }
    await deletePushSubscription(endpoint);
    res.json({ success: true, message: "Subscription removed." });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message || "Failed to remove subscription" });
  }
});

export default router;
