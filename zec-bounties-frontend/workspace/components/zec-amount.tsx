import { ZecIcon } from "@/workspace/components/zec-icon";

export function ZecAmount({
  amount,
  className = "h-3.5 w-3.5",
}: {
  amount: number;
  className?: string;
}) {
  return (
    <span className="inline-flex items-center gap-1 tabular-nums">
      <ZecIcon className={className} size={16} />
      {Number(amount).toFixed(4)}
    </span>
  );
}
