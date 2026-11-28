import express from "express";
import cors from "cors";

import { errorMiddleware } from "./middleware/error.middleware.js";
import orderRoutes from "./modules/orders/order.routes.js";
import inventoryRoutes from "./modules/inventory/inventory.routes.js";

const app = express();

app.use(
  cors({
    origin: process.env.FRONTEND_URL,
  }),
);

app.use(express.json());

app.get("/api/health", (_req, res) => {
  res.json({
    status: "ok",
    timestamp: new Date().toISOString(),
  });
});

app.use("/api/orders", orderRoutes);
app.use("/api/inventory", inventoryRoutes);

app.use(errorMiddleware);

export default app;
