import { Router } from "express";
import { getInventory, getInventoryById } from "./inventory.service.js";

const router = Router();

router.get("/", async (req, res, next) => {
  try {
    const result = await getInventory();
    res.status(200).json({
      success: true,
      data: result.items,
      total: result.total,
    });
  } catch (error) {
    console.error(error);
    next(error);
  }
});

router.get("/:id", async (req, res, next) => {
  try {
    const productId = req.params.id?.trim();

    if (!productId) {
      return res.status(400).json({
        success: false,
        error: "Invalid product",
      });
    }

    const item = await getInventoryById(productId);

    if (!item) {
      return res.status(404).json({
        success: false,
        error: `Product not found`,
      });
    }

    res.status(200).json({
      success: true,
      data: item,
    });
  } catch (error) {
    next(error);
  }
});

export default router;
