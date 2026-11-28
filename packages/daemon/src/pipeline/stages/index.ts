// SPDX-License-Identifier: MPL-2.0
import type { PlayState } from '../definitions.js';
import { AWAITING_PRODUCER_STAGE } from './awaiting-producer.js';
import { CLARIFYING_STAGE } from './clarifying.js';
import { CRITIQUING_STAGE } from './critiquing.js';
import { DECIDING_STAGE } from './deciding.js';
import { DELIVERING_STAGE } from './delivering.js';
import { EXECUTING_STAGE } from './executing.js';
import { INTEGRATING_STAGE } from './integrating.js';
import type { StageReducer } from './kit.js';
import { NEED_STAGE } from './need.js';
import { PLANNING_STAGE } from './planning.js';
import { REVIEWING_PLAN_STAGE } from './reviewing-plan.js';
import { REVIEWING_SCRIPT_STAGE } from './reviewing-script.js';
import { SCRIPTING_STAGE } from './scripting.js';

/** The stages that take events, by state. DONE and CANCELLED are final and take none. */
export const STAGES: Readonly<Partial<Record<PlayState, StageReducer>>> = {
  NEED: NEED_STAGE,
  PLANNING: PLANNING_STAGE,
  CLARIFYING: CLARIFYING_STAGE,
  REVIEWING_PLAN: REVIEWING_PLAN_STAGE,
  SCRIPTING: SCRIPTING_STAGE,
  REVIEWING_SCRIPT: REVIEWING_SCRIPT_STAGE,
  EXECUTING: EXECUTING_STAGE,
  INTEGRATING: INTEGRATING_STAGE,
  CRITIQUING: CRITIQUING_STAGE,
  DECIDING: DECIDING_STAGE,
  DELIVERING: DELIVERING_STAGE,
  AWAITING_PRODUCER: AWAITING_PRODUCER_STAGE,
};

export { GLOBAL_HANDLERS } from './global.js';
export { classifyCritique, type Classification } from './deciding.js';
export type { PlayDecision, StageReducer } from './kit.js';
