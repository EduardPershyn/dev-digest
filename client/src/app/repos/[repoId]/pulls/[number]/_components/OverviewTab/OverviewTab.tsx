"use client";

import React from "react";
import { SectionLabel } from "@devdigest/ui";
import { BlastRadius } from "../BlastRadius";
import { s } from "./styles";

interface OverviewTabProps {
  prId: string | null;
  repoId: string;
  repoFullName: string | null;
  defaultBranch: string | null;
  prBody: string | null | undefined;
}

export function OverviewTab({ prId, repoId, repoFullName, defaultBranch, prBody }: OverviewTabProps) {
  return (
    <>
      {prId && (
        <BlastRadius
          prId={prId}
          repoId={repoId}
          repoFullName={repoFullName}
          defaultBranch={defaultBranch}
        />
      )}
      {prBody && (
        <section>
          <SectionLabel icon="MessageSquare">Description</SectionLabel>
          <div style={s.descriptionBox}>{prBody}</div>
        </section>
      )}
    </>
  );
}
