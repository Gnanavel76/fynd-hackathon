import { Router } from "express";
import { cancelOrder, createOrder, getOrderById, getOrders } from "./order.service.js";
import type { CreateOrderInput } from "./order.types.js";
import { ApiError } from "../../utils/api-error.js";

const router = Router();

router.get("/", async (_req, res, next) => {
  try {
    const orders = await getOrders();
    res.status(200).json({
      success: true,
      data: orders,
      total: orders.length,
    });
  } catch (error) {
    next(error);
  }
});

router.post("/", async (req, res, next) => {
  try {
    const idempotencyKey = req.header("Idempotency-Key") ?? "";
    if (!idempotencyKey) {
      throw new ApiError(400, "Invalid request");
    }
    const body = req.body as CreateOrderInput;

    const result = await createOrder(idempotencyKey, {
      items: Array.isArray(body.items) ? body.items : [],
    });

    res
      .status(result.replayed ? 200 : 201)
      .set("Idempotent-Replayed", String(result.replayed))
      .json({
        success: true,
        data: result.order,
      });
  } catch (error) {
    next(error);
  }
});

router.get("/:id", async (req, res, next) => {
  try {
    const order = await getOrderById(req.params.id);
    res.status(200).json({ success: true, data: order });
  } catch (error) {
    next(error);
  }
});

router.post("/:id/cancel", async (req, res, next) => {
  try {
    const order = await cancelOrder(req.params.id);
    res.status(200).json({ success: true, data: order });
  } catch (error) {
    next(error);
  }
});

export default router;
