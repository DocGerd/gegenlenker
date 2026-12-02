import type { Param, TrailerSpec, TruckSpec } from '../contracts/vehicle';

const MIN_PAIR_CLEARANCE_MM = 500;

function collect(node: unknown, path: string, out: [string, Param][]): void {
  if (typeof node !== 'object' || node === null) return;
  if ('value' in node && 'status' in node && 'source' in node) {
    out.push([path, node as Param]);
    return;
  }
  for (const [key, child] of Object.entries(node)) collect(child, `${path}.${key}`, out);
}

function checkParams(spec: object, label: string): string[] {
  const found: [string, Param][] = [];
  collect(spec, label, found);
  const problems: string[] = [];
  for (const [path, p] of found) {
    if (!Number.isFinite(p.value)) problems.push(`${path}: value is not finite`);
    if (p.status === 'sourced' && !/^https:\/\//.test(p.source)) {
      problems.push(`${path}: sourced parameter needs an https URL`);
    } else if (p.status === 'estimate' && p.source.trim() === '') {
      problems.push(`${path}: estimate needs a basis`);
    }
  }
  return problems;
}

export function validateTruck(t: TruckSpec): string[] {
  const problems = checkParams(t, t.id);
  if (
    t.length !== undefined &&
    t.frontOverhang.value + t.wheelbase.value + t.rearOverhang.value !== t.length.value
  ) {
    problems.push(`${t.id}: overhangs and wheelbase do not add up to length`);
  }
  if (!(t.eye.leftOfCentre.value > 0 && t.eye.leftOfCentre.value < t.width.value / 2)) {
    problems.push(`${t.id}: eye must lie left of centre and inside the body width`);
  }
  if (!(t.eye.behindBumper.value < t.frontOverhang.value + t.wheelbase.value)) {
    problems.push(`${t.id}: eye must lie ahead of the rear axle`);
  }
  const { sideSill, sideGlassLength } = t.cab;
  if (
    !(sideSill.dip.value >= 0 && sideSill.dip.value < sideSill.dipLength.value) ||
    !(sideSill.dipLength.value < sideGlassLength.value)
  ) {
    problems.push(
      `${t.id}: the side sill's step must fit its dipped section, inside the side glass`,
    );
  }
  if (!(t.mirror.lateral.value >= t.width.value / 2)) {
    problems.push(`${t.id}: mirror pivot must lie outside the body`);
  }
  return problems;
}

export function validateTrailer(t: TrailerSpec): string[] {
  const problems = checkParams(t, t.id);
  const count = t.rearAxleCount.value;
  if (count !== 1 && count !== 2) problems.push(`${t.id}: rear axle count must be 1 or 2`);
  if ((t.rearAxleSpacing !== undefined) !== count > 1) {
    problems.push(`${t.id}: rear axle spacing must be set exactly for multi-axle groups`);
  }
  if ((t.rampHeight !== undefined) !== (t.body === 'low-loader')) {
    problems.push(`${t.id}: ramp height must be set exactly for low-loaders`);
  }
  if ((t.swapBodyHeight !== undefined) !== (t.body === 'box')) {
    problems.push(`${t.id}: swap body height must be set exactly for box bodies`);
  }
  if ((t.housingHeight !== undefined) !== (t.body === 'light-mast' || t.body === 'compressor')) {
    problems.push(
      `${t.id}: housing height must be set exactly for light-mast and compressor bodies`,
    );
  }
  if (
    t.housingWidth !== undefined &&
    (t.body !== 'light-mast' || !(t.housingWidth.value < t.width.value))
  ) {
    problems.push(`${t.id}: housing width must be a light-mast's and less than its width`);
  }
  if ((t.mudguardLength !== undefined) !== (t.housingWidth !== undefined)) {
    problems.push(`${t.id}: mudguard length must be set exactly with a housing width`);
  }
  if ((t.mudguardHeight !== undefined) !== (t.housingWidth !== undefined)) {
    problems.push(`${t.id}: mudguard height must be set exactly with a housing width`);
  }
  if (t.joint === 'rigid') {
    if (
      t.lengthToEye !== undefined &&
      t.drawbar.value + t.rearOverhang.value !== t.lengthToEye.value
    ) {
      problems.push(`${t.id}: drawbar and rear overhang do not add up to length to eye`);
    }
    if (!(t.frontOverhang.value < t.drawbar.value)) {
      problems.push(`${t.id}: body front must lie behind the drawbar eye`);
    }
  } else if (
    t.lengthToEye !== undefined &&
    t.drawbar.value + t.wheelbase.value + t.rearOverhang.value !== t.lengthToEye.value
  ) {
    problems.push(`${t.id}: drawbar, wheelbase and rear overhang do not add up to length to eye`);
  }
  const limits: (readonly [string, Param])[] = [['coupling', t.couplingLimit]];
  if (t.joint === 'turntable') limits.push(['turntable', t.turntableLimit]);
  for (const [name, limit] of limits) {
    if (!(limit.value > 0 && limit.value < 90)) {
      problems.push(`${t.id}: ${name} limit must be between 0 and 90 degrees`);
    }
  }
  return problems;
}

export function validatePair(t: TruckSpec, r: TrailerSpec): string[] {
  const clearance =
    t.couplingOffset.value + r.drawbar.value - r.frontOverhang.value - t.rearOverhang.value;
  return clearance >= MIN_PAIR_CLEARANCE_MM
    ? []
    : [`${t.id} + ${r.id}: rear clearance ${clearance} mm is below ${MIN_PAIR_CLEARANCE_MM} mm`];
}
