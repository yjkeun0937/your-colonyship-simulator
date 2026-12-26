/** 항성계·지형 생성기. 화면과 분리된 순수 계산이고, 규칙은 기획 문서 5장을 따른다 */
export * from './tables';
export * from './system';
export { calc, giantOrbit, gravityBuild, layer, METRICS, tileName, type TraceRow } from './calc';
export { coverOf, featureChance, featureName, generateSurface, richVein, setFeature, type Surface } from './surface';
export { distances, latOfRow, noise3, rowOfLat } from './grid';
export { clamp, drawBonus, hash32, rng } from './rng';
