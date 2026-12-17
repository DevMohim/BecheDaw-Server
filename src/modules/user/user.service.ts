import type { Request, Response } from "express";
import { userCollection } from "../../config/collections.js";

export  const getAllUser =async (req: Request, res: Response) => {
   const result = await userCollection.find().toArray()
  res.send({ success: true, message: "All user retrive succesfull" , data:result });
};
export  const getUsers =async (req: Request, res: Response) => {
   const query = {
     role: { $in: ["user"] },
   };
   const result = await userCollection.find(query).toArray()
  res.send({
    success: true,
    message: "Users retrive succesfull",
    data: result,
  });
};


export  const getSeller =async (req: Request, res: Response) => {
   const query = {
     role: { $in: ["seller"] },
   };
   const result = await userCollection.find(query).toArray()
  res.send({
    success: true,
    message: "Sellers retrive succesfull",
    data: result,
  });
};
