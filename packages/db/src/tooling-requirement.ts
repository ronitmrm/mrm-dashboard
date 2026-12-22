/** Written in Tooling Master when a tool is required but not available yet. Blank means not required. */
export const toolingToMake = "TO MAKE"

export function isToolingToMake(value: unknown) {
  return /^to[\s_-]*make$/i.test(String(value ?? "").trim())
}

export function hasToolingToMake(row: Record<string, unknown>) {
  return [
    row.fixture ?? row.FIXTURE,
    row.tooling ?? row.TOOLING,
    row.foamTool ?? row["FOAM TOOL"],
  ].some(isToolingToMake)
}
