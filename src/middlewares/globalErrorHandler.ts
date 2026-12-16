import type { ErrorRequestHandler } from "express";

import AppError from "../errors/appError.js";
const globalErrorHandler: ErrorRequestHandler = (err, req, res, next) => {
  let statusCode = 500;
  let message = "Internal Server Error";
  if (err instanceof AppError) {
    statusCode = err.statusCode;
    message = err.message;
  }
  if (res.headersSent) {
    return next(err);
  }
  if (statusCode === 500) {
    console.error(err);
  }
  res.status(statusCode).json({
    success: false,
    message,
  });
};
export default globalErrorHandler;
