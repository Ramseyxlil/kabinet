// shadcn/ui card.
import type { ComponentProps } from "react";
import { cn } from "../../lib/utils";

export const Card = ({ className, ...p }: ComponentProps<"div">) => <div data-slot="card" className={cn("rounded-xl border border-line bg-white shadow-xs", className)} {...p} />;
export const CardHeader = ({ className, ...p }: ComponentProps<"div">) => <div className={cn("flex flex-col gap-1 p-4 pb-2", className)} {...p} />;
export const CardTitle = ({ className, ...p }: ComponentProps<"h2">) => <h2 className={cn("text-[15px] font-semibold leading-tight", className)} {...p} />;
export const CardContent = ({ className, ...p }: ComponentProps<"div">) => <div className={cn("p-4 pt-2", className)} {...p} />;
