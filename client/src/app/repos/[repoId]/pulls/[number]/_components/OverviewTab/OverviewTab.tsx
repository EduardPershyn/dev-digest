"use client";

import React from "react";
import { SectionLabel } from "@devdigest/ui";
import { PrBriefSection } from "../PrBriefSection";
import { s } from "./styles";

interface OverviewTabProps {
  prId: string | null;
  repoId: string;
  repoFullName: string | null;
  defaultBranch: string | null;
  prBody: string | null | undefined;
  /** Open a file (and line) on Files changed. */
  onOpenFile: (path: string, line: number | null) => void;
}

/** Overview: the PR Brief (with Intent and Blast Radius inside it), then the Description (G-8). */
export function OverviewTab({ prId, repoId, repoFullName, defaultBranch, prBody, onOpenFile }: OverviewTabProps) {
  return (
    <>
      {prId && (
        <PrBriefSection
          prId={prId}
          repoId={repoId}
          repoFullName={repoFullName}
          defaultBranch={defaultBranch}
          onOpenFile={onOpenFile}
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
