import { z } from "zod";

const CheckItemSchema = z.object({
  code: z.string().min(1),
  text: z.string().min(1),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});

export const FlatRateCheckItemsSchema = z.array(CheckItemSchema).nullish();

export type FlatRateCheckItem = z.infer<typeof CheckItemSchema>;
export type FlatRateAcknowledgement = {
  confirmed: boolean;
  acknowledgedCheckItems?: Pick<FlatRateCheckItem, "code" | "sha256">[];
};
