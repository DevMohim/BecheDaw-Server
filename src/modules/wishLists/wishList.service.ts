import { ObjectId } from "mongodb";
import { userCollection } from "../../config/collections.js";

export const toggleWishlist = async (userId: string, listingId: string) => {
  // Validate ObjectIds
  if (!ObjectId.isValid(userId) || !ObjectId.isValid(listingId)) {
    return { success: false, message: "Invalid IDs" };
  }

  const userObjectId = new ObjectId(userId);
  const listingObjectId = new ObjectId(listingId);

  // Find current user
  const user = await userCollection.findOne({ _id: userObjectId });

  if (!user) {
    return { success: false, message: "User not found" };
  }

  // Check if listing is already in wishlist
  const wishlist = user.wishlist || [];
  const isInWishlist = wishlist.some(
    (id: ObjectId) => id.equals(listingObjectId)
  );

  let updatedWishlist: ObjectId[];

  if (isInWishlist) {
    // Remove from wishlist
    updatedWishlist = wishlist.filter(
      (id: ObjectId) => !id.equals(listingObjectId)
    );
  } else {
    // Add to wishlist
    updatedWishlist = [...wishlist, listingObjectId];
  }

  // Update user's wishlist
  await userCollection.updateOne(
    { _id: userObjectId },
    { $set: { wishlist: updatedWishlist } }
  );

  // Fetch updated user
  const updatedUser = await userCollection.findOne({ _id: userObjectId });

  return {
    success: true,
    wishlisted: !isInWishlist,
    wishlist: updatedUser?.wishlist
      ?.map((id: ObjectId) => id.toString()) || [],
  };
};

export const getWishlist = async (userId: string) => {
  if (!ObjectId.isValid(userId)) {
    return { success: false, message: "Invalid user ID" };
  }

  const userObjectId = new ObjectId(userId);
  const user = await userCollection.findOne(
    { _id: userObjectId },
    { projection: { wishlist: 1 } }
  );

  return {
    success: true,
    wishlist: user?.wishlist
      ?.map((id: ObjectId) => id.toString()) || [],
  };
};
