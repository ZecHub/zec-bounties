"use client";

import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/workspace/components/ui/button";

export function usePagination<T>(items: T[], pageSize = 20, resetKey = "") {
  const [page, setPage] = useState(1);

  // Back to page 1 whenever the filters change
  useEffect(() => {
    setPage(1);
  }, [resetKey]);

  const totalPages = Math.max(1, Math.ceil(items.length / pageSize));
  const currentPage = Math.min(page, totalPages); // clamp if the list shrinks

  const pageItems = useMemo(
    () => items.slice((currentPage - 1) * pageSize, currentPage * pageSize),
    [items, currentPage, pageSize],
  );

  return {
    pageItems,
    page: currentPage,
    totalPages,
    setPage: (n: number) => setPage(Math.min(Math.max(1, n), totalPages)),
  };
}

export function Pagination({
  page,
  totalPages,
  onPageChange,
  hasMore = false,
  className = "",
}: {
  page: number;
  totalPages: number;
  onPageChange: (page: number) => void;
  hasMore?: boolean; // more items still loading in the background
  className?: string;
}) {
  if (totalPages <= 1 && !hasMore) return null;

  return (
    <nav
      aria-label="Pagination"
      className={`flex items-center justify-between gap-3 ${className}`}
    >
      <Button
        variant="outline"
        size="sm"
        onClick={() => onPageChange(page - 1)}
        disabled={page === 1}
      >
        <ChevronLeft className="mr-1 h-4 w-4" />
        Previous
      </Button>

      <span className="text-sm text-muted-foreground" aria-live="polite">
        Page {page} of {totalPages}
        {hasMore && "+"}
      </span>

      <Button
        variant="outline"
        size="sm"
        onClick={() => onPageChange(page + 1)}
        disabled={page === totalPages}
      >
        Next
        <ChevronRight className="ml-1 h-4 w-4" />
      </Button>
    </nav>
  );
}
