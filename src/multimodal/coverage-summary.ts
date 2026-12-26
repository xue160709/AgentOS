export const OMNI_CONTROL_COVERAGE = {
  tsxFileCount: 104,
  nativeControls: {
    total: 697,
    covered: 697,
    missing: 0,
  },
  customInteractiveControls: {
    total: 112,
    covered: 112,
    missing: 0,
  },
  manualOnlyScenarioCount: 9,
} as const

export function omniControlCoverageMissingCount(): number {
  return OMNI_CONTROL_COVERAGE.nativeControls.missing + OMNI_CONTROL_COVERAGE.customInteractiveControls.missing
}
