"use client";

import { useEffect, useState } from "react";
import { ArrowUpRight, ExternalLink } from "lucide-react";
import { Badge } from "@/workspace/components/ui/badge";

const DAO_PROPOSAL_CONTRACT =
  "juno14futcfehnc8fn4nz6gtm25svn05mzz09ju8rtj0jvven2hpxj85s0q8a55";
const DAO_DAO_LOGO_URL =
  "https://pbs.twimg.com/profile_images/1487643355353796610/OAvKjhNZ_400x400.jpg";
const DAO_PROPOSALS_URL =
  "https://daodao.zone/dao/juno1nktrulhakwm0n3wlyajpwxyg54n39xx4y8hdaqlty7mymf85vweq7m6t0y/proposals";
const PROPOSAL_COUNT = 3;

interface DaoProposal {
  id: number;
  proposal: {
    title: string;
    status: string;
  };
}

interface DaoProposalResponse {
  data?: {
    proposals?: DaoProposal[];
  };
}

function statusClassName(status: string) {
  if (/executed|passed|completed/i.test(status))
    return "border-green-600/30 bg-green-600/10 text-green-800 dark:text-green-300";
  // DAO DAO marks a rejected proposal as "closed" once it is wrapped up.
  if (/reject|fail|closed/i.test(status))
    return "border-red-600/30 bg-red-600/10 text-red-800 dark:text-red-300";
  return "border-blue-500/30 bg-blue-500/10 text-blue-800 dark:text-blue-300";
}

/** The latest ZecHub DAO proposals, read live from the DAO DAO contract. */
export function DaoGrantsSection() {
  const [proposals, setProposals] = useState<DaoProposal[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const query = btoa(
      JSON.stringify({ reverse_proposals: { limit: PROPOSAL_COUNT } }),
    );

    fetch(
      `https://juno-api.polkachu.com/cosmwasm/wasm/v1/contract/${DAO_PROPOSAL_CONTRACT}/smart/${query}`,
      { signal: controller.signal },
    )
      .then((response) => {
        if (!response.ok) throw new Error("Failed to fetch DAO proposals");
        return response.json() as Promise<DaoProposalResponse>;
      })
      .then((result) => {
        if (!Array.isArray(result.data?.proposals)) {
          throw new Error("Invalid DAO proposal response");
        }
        setProposals(result.data.proposals.slice(0, PROPOSAL_COUNT));
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        console.error("Failed to fetch DAO proposals:", error);
        setFailed(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, []);

  const message = loading
    ? "Loading recent proposals…"
    : failed
      ? "Recent proposals could not be loaded. Use “View proposals” to see them on DAO DAO."
      : proposals.length === 0
        ? "No proposals are available right now."
        : null;

  return (
    <section id="grants" className="scroll-mt-20 pt-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-base sm:text-xl font-bold">DAO Grants</h2>
        <a
          href={DAO_PROPOSALS_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex shrink-0 items-center gap-1 text-sm font-medium text-primary hover:underline"
        >
          View proposals <ArrowUpRight className="h-4 w-4" />
        </a>
      </div>

      {message ? (
        <p className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">
          {message}
        </p>
      ) : (
        <ol className="space-y-2">
          {proposals.map(({ id, proposal }) => (
            <li key={id}>
              <a
                href={`${DAO_PROPOSALS_URL}/${id}`}
                target="_blank"
                rel="noopener noreferrer"
                className="group flex items-start gap-3 rounded-xl border bg-card p-3 transition-colors hover:border-primary/40 hover:bg-muted/40"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-background">
                  <img
                    src={DAO_DAO_LOGO_URL}
                    alt="DAO DAO logo"
                    width={36}
                    height={36}
                    className="h-full w-full object-cover"
                  />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-medium leading-snug break-words group-hover:text-primary">
                    {proposal.title}
                  </span>
                  <span className="mt-1 hidden text-xs text-muted-foreground imd:block">
                    Proposal #{id}
                  </span>
                </span>
                <Badge
                  variant="secondary"
                  className={`shrink-0 capitalize ${statusClassName(proposal.status)}`}
                >
                  {proposal.status.replaceAll("_", " ")}
                </Badge>
                <ExternalLink className="mt-1 h-4 w-4 shrink-0 text-muted-foreground" />
              </a>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
