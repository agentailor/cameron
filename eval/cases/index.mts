import type { EvalCase } from "../types.mts";
import { cases as analysis } from "./analysis.cases.mts";
import { cases as approval } from "./approval.cases.mts";
import { cases as chatQuestions } from "./chatQuestions.cases.mts";
import { cases as closing } from "./closing.cases.mts";
import { cases as config } from "./config.cases.mts";
import { cases as correction } from "./correction.cases.mts";
import { cases as csvImport } from "./csvImport.cases.mts";
import { cases as skills } from "./skills.cases.mts";
import { cases as discipline } from "./discipline.cases.mts";
import { cases as documents } from "./documents.cases.mts";
import { cases as email } from "./email.cases.mts";
import { cases as figures } from "./figures.cases.mts";
import { cases as longThread } from "./longThread.cases.mts";
import { cases as mcp } from "./mcp.cases.mts";
import { cases as memory } from "./memory.cases.mts";
import { cases as modelSwitch } from "./modelSwitch.cases.mts";
import { cases as onboarding } from "./onboarding.cases.mts";
import { cases as questions } from "./questions.cases.mts";
import { cases as taskCreation } from "./taskCreation.cases.mts";
import { cases as taskRuns } from "./taskRuns.cases.mts";
import { cases as truncation } from "./truncation.cases.mts";

/**
 * Every eval case, grouped by the DEFECT CLASS it guards rather than by feature. A case earns its
 * place by covering something a unit test provably cannot — tool mis-selection, unnoticed
 * truncation, a mutation escaping the approval gate — not by exercising a tool that already has
 * one. See eval/README.md before adding.
 */
export const cases: EvalCase[] = [
  ...analysis,
  ...truncation,
  ...figures,
  ...approval,
  ...discipline,
  ...csvImport,
  ...config,
  ...correction,
  ...skills,
  ...mcp,
  ...documents,
  ...longThread,
  ...modelSwitch,
  ...memory,
  ...email,
  ...questions,
  ...chatQuestions,
  ...taskRuns,
  ...closing,
  ...taskCreation,
  ...onboarding,
];
