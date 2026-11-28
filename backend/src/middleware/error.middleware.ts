import type { ErrorRequestHandler } from "express";
import { ApiError } from "../utils/api-error.js";

export const errorMiddleware: ErrorRequestHandler = (error, req, res, next) => {
  if (res.headersSent) {
    return next(error);
  }

  if (error instanceof ApiError) {
    const { statusCode, message, name, stack, ...details } = error;

    return res.status(statusCode).json({
      success: false,
      error: {
        message,
        ...details,
      },
    });
  }

  return res.status(500).json({
    success: false,
    error: {
      message: "An unexpected error occurred",
    },
  });
};
