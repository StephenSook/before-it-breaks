// Called once per distinct app. A working new call has no finding but still counts as use.
export function movedCounts(count, report) {
  const moved = report.calls.filter(call => call.alreadyMoved);
  const retiring = [...report.calls.filter(call => !call.alreadyMoved), ...report.reportOnly];
  if (report.usesMoved) count.appsUsingNewCall++;
  if (moved.length) count.appsWithMissingTotal++;
  count.missingTotalPlaces += moved.length;
  return { moved, retiring };
}
