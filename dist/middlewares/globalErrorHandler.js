import multer from "multer";
import AppError from "../errors/appError.js";
const globalErrorHandler = (err, req, res, next) => {
    let statusCode = 500;
    let message = "Internal Server Error";
    if (err instanceof AppError) {
        statusCode = err.statusCode;
        message = err.message;
    }
    else if (err instanceof multer.MulterError) {
        statusCode = 400;
        if (err.code === "LIMIT_FILE_SIZE") {
            message = "Each image must be 5MB or smaller";
        }
        else if (err.code === "LIMIT_UNEXPECTED_FILE") {
            message = "Too many images or unexpected file field";
        }
        else {
            message = err.message;
        }
    }
    else if (err instanceof Error && err.message === "Only image files are allowed!") {
        statusCode = 400;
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
