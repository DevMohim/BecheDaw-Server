import uploadToCloudinary from "../../utils/upload-to-cloudinary.js";
export const uploadImage = async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({
                success: false,
                message: "Image is required",
            });
        }
        const result = await uploadToCloudinary(req.file);
        return res.status(200).json({
            success: true,
            message: "Image uploaded successfully",
            data: {
                imageUrl: result.secure_url,
                publicId: result.public_id,
            },
        });
    }
    catch (error) {
        console.error("Cloudinary Upload Error:", error);
        return res.status(500).json({
            success: false,
            message: "Image upload failed",
            error: error instanceof Error ? error.message : error,
        });
    }
};
