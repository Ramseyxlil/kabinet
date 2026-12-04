// shadcn/ui badge.
import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "../../lib/utils";

const badgeVariants = cva("inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-semibold", {
  variants: { variant: { default: "bg-brand-soft text-brand", muted: "bg-canvas text-muted", warn: "bg-warn-soft text-warn", danger: "bg-danger-soft text-danger" } },
  defaultVariants: { variant: "default" },
});

export const Badge = ({ className, variant, ...p }: ComponentProps<"span"> & VariantProps<typeof badgeVariants>) => <span className={cn(badgeVariants({ variant }), className)} {...p} />;
