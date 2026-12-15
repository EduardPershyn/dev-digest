/* DisagreementSection — "Where agents disagree" (SPEC-04 AC-29…AC-31): one row per finding
   group with its location and title, and one take per agent of the run — the severity and
   original title of its finding, "did not flag" for a done agent without one, or the agent's
   status. "Show only conflicts" (on by default) filters to the groups the server marked as
   conflicts; off, it is the run's grouped view (Q-3). Everything is text (NFR-3). */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { SeverityBadge, Toggle } from "@devdigest/ui";
import type { FindingGroup, MultiAgentRunAgent } from "@devdigest/shared";
import { anyRunning, locationLabel, takesFor, visibleGroups, type Take } from "@/lib/multi-agent";
import { s } from "./styles";

function TakeItem({ take }: { take: Take }) {
  const t = useTranslations("runs.multiAgent.results");
  const id = React.useId();
  const { label } = take;
  return (
    <li aria-labelledby={id} style={s.take}>
      <span id={id} style={s.takeAgent}>
        {take.agentName ?? t("unknownAgent")}
      </span>
      {typeof label === "object" ? (
        <span style={s.takeFinding}>
          <SeverityBadge severity={label.severity} />
          <span style={s.takeTitle}>{label.title}</span>
        </span>
      ) : label === "did_not_flag" ? (
        <span style={s.didNotFlag}>{t("conflicts.didNotFlag")}</span>
      ) : (
        <span style={s.takeStatus}>{t(`status.${label}`)}</span>
      )}
    </li>
  );
}

function GroupRow({ group, agents }: { group: FindingGroup; agents: MultiAgentRunAgent[] }) {
  const id = React.useId();
  return (
    <li aria-labelledby={id} style={s.row}>
      <div style={s.rowHead}>
        <span id={id} className="mono" style={s.location}>
          {locationLabel(group)}
        </span>
        <span style={s.rowTitle}>{group.title}</span>
      </div>
      <ul style={s.takes}>
        {takesFor(group, agents).map((take) => (
          <TakeItem key={take.runId} take={take} />
        ))}
      </ul>
    </li>
  );
}

export function DisagreementSection({
  groups,
  agents,
}: {
  groups: FindingGroup[];
  agents: MultiAgentRunAgent[];
}) {
  const t = useTranslations("runs.multiAgent.results.conflicts");
  const [onlyConflicts, setOnlyConflicts] = React.useState(true);
  const shown = visibleGroups(groups, onlyConflicts);

  return (
    <section style={s.section}>
      <div style={s.head}>
        <h2 style={s.title}>{t("title")}</h2>
        <label style={s.toggle}>
          <Toggle on={onlyConflicts} onChange={setOnlyConflicts} size={14} />
          <span>{t("onlyConflicts")}</span>
        </label>
      </div>
      {shown.length === 0 ? (
        <p style={s.empty}>
          {!onlyConflicts
            ? t("emptyGroups")
            : anyRunning({ agents })
              ? t("emptyConflictsRunning")
              : t("emptyConflicts")}
        </p>
      ) : (
        <ul style={s.rows}>
          {shown.map((g) => (
            <GroupRow key={g.id} group={g} agents={agents} />
          ))}
        </ul>
      )}
    </section>
  );
}
