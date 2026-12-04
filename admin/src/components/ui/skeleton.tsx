// shadcn/ui skeleton. Still when the person asked for reduced motion.
import type { ComponentProps } from "react";
import { cn } from "../../lib/utils";

export const Skeleton = ({ className, ...p }: ComponentProps<"div">) => <div aria-hidden="true" className={cn("rounded-md bg-line/70 motion-safe:animate-pulse", className)} {...p} />;
