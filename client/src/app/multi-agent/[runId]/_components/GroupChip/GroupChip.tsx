/* GroupChip — "+N agents" on a finding that other agents of the run also raised (SPEC-04
   AC-28). Names the other agents in its text and tooltip; their original text is in their own
   column or tab. Renders nothing for a lone finding. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { s } from "./styles";

export function GroupChip({ names }: { names: (string | null)[] }) {
  const t = useTranslations("runs.multiAgent.results");
  if (names.length === 0) return null;
  const list = names.map((n) => n ?? t("unknownAgent")).join(", ");
  return (
    <span style={s.chip} title={list}>
      {t("chip", { count: names.length, names: list })}
    </span>
  );
}
