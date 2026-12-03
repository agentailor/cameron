/** What deleting a task removes, in words that fit one run or several. */
export function deletionNote(runCount: number): string {
  if (runCount === 0) return "It has no runs yet; its settings and grants go with it.";
  if (runCount === 1) {
    return (
      "This deletes its run, the run's conversation and its record of what it wrote, and the " +
      "task's settings and grants. Expenses the run logged stay in your ledger."
    );
  }
  return (
    `This deletes its ${runCount} runs, their conversations and their records of what they ` +
    "wrote, and the task's settings and grants. Expenses its runs logged stay in your ledger."
  );
}
