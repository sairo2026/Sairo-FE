import { demoExportHandlers, demoImportHandlers } from "./import-engine/handlers";

export { applyDemoSeed } from "./apply";
export { DemoBadge } from "./badge";
/** 기본 모의 핸들러보다 먼저 맞춰 보도록 worker.use로 등록한다(자료 이전 엔진과 내보내기 내려받기). */
export const demoHandlers = [...demoImportHandlers, ...demoExportHandlers];
