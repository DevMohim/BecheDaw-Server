const sendResponse = (res, options) => {
    const { statusCode, success, message, data } = options;
    res.status(statusCode).json({
        success,
        message,
        data,
    });
};
export default sendResponse;
