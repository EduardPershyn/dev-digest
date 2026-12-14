/* EvalsTab — the agent editor's Evals tab (SPEC-03 R10): the agent's eval cases
   (CasesList, with the open one in CaseView) and its run history with Run eval
   and Compare (RunHistory). */
"use client";

import React from "react";
import type { Agent } from "@devdigest/shared";
import { CasesList } from "./_components/CasesList";
import { CaseView } from "./_components/CaseView";
import { RunHistory } from "./_components/RunHistory";
import { s } from "./styles";

export function EvalsTab({ agent }: { agent: Agent }) {
  const [openCaseId, setOpenCaseId] = React.useState<string | null>(null);
  return (
    <div style={s.wrap}>
      <RunHistory agentId={agent.id} />
      <div style={s.divider} />
      <CasesList agentId={agent.id} openCaseId={openCaseId} onOpen={setOpenCaseId} />
      {openCaseId && <CaseView key={openCaseId} caseId={openCaseId} onClose={() => setOpenCaseId(null)} />}
    </div>
  );
}
