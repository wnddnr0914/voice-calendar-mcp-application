/**
 * zod 스키마 (소유: C0). 도구 입력 스키마는 MCP 도구 정의에 그대로 쓰인다.
 * 도구 WP(T1~T6)는 스키마를 고치지 않고 핸들러만 만든다.
 */
import { z } from 'zod';
import { WEEKDAYS } from './types';

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const toMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

export const IsoDateTimeSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?\+09:00$/, 'YYYY-MM-DDTHH:mm[:ss]+09:00 형식이어야 합니다');
export const IsoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD 형식이어야 합니다');
export const HHmmSchema = z.string().regex(HHMM, 'HH:mm(24시간제) 형식이어야 합니다');
export const IsoDurationSchema = z
  .string()
  .regex(/^-?P(?=\d|T\d)(\d+W)?(\d+D)?(T(?=\d)(\d+H)?(\d+M)?)?$/, "ISO 8601 기간이어야 합니다. 예: '-P14D', 'P1D', 'PT90M'");
export const WeekdaySchema = z.enum(WEEKDAYS as unknown as ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU']);
export const ScopeSchema = z.enum(['this', 'following', 'all']);

export const SpanSchema = z
  .object({ start: HHmmSchema, end: HHmmSchema })
  .strict()
  .refine((s) => toMin(s.end) > toMin(s.start), { message: '끝 시각이 시작 시각보다 늦어야 합니다' });

export const RecurrenceSchema = z
  .object({
    freq: z.enum(['daily', 'weekly', 'monthly', 'yearly']),
    interval: z.number().int().min(1).max(12).optional(),
    by_weekday: z.array(WeekdaySchema).min(1).max(7).optional(),
    by_month_day: z.number().int().min(1).max(31).optional(),
    by_set_pos: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(-1)]).optional(),
    until: IsoDateSchema.optional(),
    count: z.number().int().min(1).max(366).optional(),
  })
  .strict()
  .superRefine((r, ctx) => {
    if (r.until && r.count) ctx.addIssue({ code: 'custom', message: 'until과 count는 함께 쓸 수 없습니다' });
    if (r.freq === 'weekly' && !r.by_weekday?.length)
      ctx.addIssue({ code: 'custom', message: 'weekly는 by_weekday가 필요합니다' });
    if (r.freq === 'monthly') {
      const byDay = r.by_month_day !== undefined;
      const byPos = r.by_set_pos !== undefined;
      if (byDay === byPos)
        ctx.addIssue({ code: 'custom', message: 'monthly는 by_month_day 또는 by_set_pos+by_weekday 중 하나만 씁니다' });
      if (byPos && r.by_weekday?.length !== 1)
        ctx.addIssue({ code: 'custom', message: 'by_set_pos는 by_weekday 1개와 함께 씁니다' });
    }
    if (r.by_set_pos !== undefined && r.freq !== 'monthly')
      ctx.addIssue({ code: 'custom', message: 'by_set_pos는 monthly에서만 씁니다' });
  });

export const AnchorSchema = z
  .object({
    query: z.string().min(1).max(50),
    offset: IsoDurationSchema,
    keep_time: z.boolean(),
    time: HHmmSchema.optional(),
  })
  .strict()
  .refine((a) => a.keep_time || a.time !== undefined, { message: 'keep_time이 false면 time이 필요합니다' });

export const LunarSpecSchema = z
  .object({
    month: z.number().int().min(1).max(12),
    day: z.number().int().min(1).max(30),
    leap: z.boolean().default(false),
    years: z.number().int().min(1).max(10).default(10),
  })
  .strict();

export const AmpmRangeSchema = z
  .object({ from: z.number().int().min(1).max(12), to: z.number().int().min(1).max(12), ampm: z.enum(['am', 'pm']) })
  .strict()
  .refine((r) => r.to >= r.from, { message: 'to는 from 이상이어야 합니다' });

const RulesShape = {
  timezone: z.literal('Asia/Seoul'),
  week_start: z.enum(['monday', 'sunday']),
  default_duration_min: z.number().int().min(5).max(480),
  work_hours: SpanSchema,
  lunch: SpanSchema,
  focus_blocks: z.array(SpanSchema.and(z.object({ weekday: WeekdaySchema }))).max(20),
  max_meetings_per_day: z.number().int().min(1).max(20),
  buffer_min: z.number().int().min(0).max(120),
  vacation_keywords: z.array(z.string().min(1).max(10)).max(20),
  travel: z.object({ mode: z.enum(['car', 'transit']), check: z.boolean() }).strict(),
  places: z.record(z.string().min(1).max(20), z.string().min(1).max(200)),
  ampm_default: z.array(AmpmRangeSchema).max(12),
  time_words: z.record(z.string().min(1).max(10), HHmmSchema),
  aliases: z.record(z.string().min(1).max(20), z.string().min(1).max(20)),
};

export const RulesSchema = z.object(RulesShape).strict();

/**
 * update_rules 입력: 바꿀 최상위 키만 담은 부분 객체. 중첩 객체(work_hours 등)는 통째로 바꾼다.
 * timezone은 바꿀 수 없다.
 */
export const RulesPatchSchema = z
  .object(RulesShape)
  .partial()
  .strict()
  .refine((p) => Object.keys(p).length > 0, { message: '바꿀 항목이 하나 이상 있어야 합니다' })
  .refine((p) => p.timezone === undefined, { message: 'timezone은 바꿀 수 없습니다' });

// ───────────────────────── 도구 입력 스키마 (기획서 '도구 명세' + D-13, D-34) ─────────────────────────

export const GetContextInput = z.object({}).strict();

export const UpdateRulesInput = RulesPatchSchema;

export const ListEventsInput = z
  .object({
    from: IsoDateTimeSchema,
    to: IsoDateTimeSchema,
    query: z.string().min(1).max(50).optional(),
    max: z.number().int().min(1).max(10).default(3),
  })
  .strict();

export const FindFreeTimeInput = z
  .object({
    from: IsoDateTimeSchema,
    to: IsoDateTimeSchema,
    duration_min: z.number().int().min(5).max(480),
    location: z.string().min(1).max(100).optional(),
  })
  .strict();

export const ConvertLunarInput = z
  .object({
    month: z.number().int().min(1).max(12),
    day: z.number().int().min(1).max(30),
    leap: z.boolean().default(false),
    years: z.array(z.number().int().min(1900).max(2100)).min(1).max(20),
  })
  .strict();

export const PrepareEventInput = z
  .object({
    title: z.string().min(1).max(100),
    start: IsoDateTimeSchema.optional(),
    end: IsoDateTimeSchema.optional(),
    duration_min: z.number().int().min(5).max(1440).optional(),
    all_day: z.boolean().optional(),
    anchor: AnchorSchema.optional(),
    lunar: LunarSpecSchema.optional(),
    location: z.string().min(1).max(100).optional(),
    recurrence: RecurrenceSchema.optional(),
    skip_dates: z.array(IsoDateSchema).max(50).optional(),
    /** 사용자가 말한 날짜·시각 부분 원문. 고치지 않고 그대로. 비어 있으면 NO_UTTERANCE 경고 */
    utterance: z.string().max(200),
  })
  .strict()
  .superRefine((v, ctx) => {
    const ways = [v.start, v.anchor, v.lunar].filter((x) => x !== undefined).length;
    if (ways !== 1) ctx.addIssue({ code: 'custom', message: 'start, anchor, lunar 중 정확히 하나를 줍니다' });
    if (v.end && v.duration_min) ctx.addIssue({ code: 'custom', message: 'end와 duration_min은 함께 쓸 수 없습니다' });
    if (v.lunar && (v.recurrence || v.end || v.duration_min))
      ctx.addIssue({ code: 'custom', message: 'lunar는 종일 일정이라 recurrence, end, duration_min을 쓰지 않습니다' });
    if (v.anchor && v.recurrence) ctx.addIssue({ code: 'custom', message: 'anchor와 recurrence는 함께 쓸 수 없습니다' });
    if (v.all_day && v.start && !/T00:00(:00)?\+09:00$/.test(v.start))
      ctx.addIssue({ code: 'custom', message: '종일 일정의 start는 그날 00:00이어야 합니다' });
  });

export const TargetSchema = z
  .object({
    event_id: z.string().min(1).max(1024).optional(),
    query: z.string().min(1).max(50).optional(),
    date: IsoDateSchema.optional(),
  })
  .strict()
  .refine((t) => t.event_id !== undefined || t.date !== undefined, {
    message: 'event_id 또는 date가 필요합니다',
  });

export const PrepareUpdateInput = z
  .object({
    target: TargetSchema,
    changes: z
      .object({
        title: z.string().min(1).max(100).optional(),
        start: IsoDateTimeSchema.optional(),
        end: IsoDateTimeSchema.optional(),
        duration_min: z.number().int().min(5).max(1440).optional(),
        /** '한 시간 뒤로' = 60, '30분 앞당겨' = -30. 서버가 계산한다 */
        shift_min: z.number().int().min(-10080).max(10080).optional(),
        location: z.string().min(1).max(100).optional(),
      })
      .strict()
      .refine((c) => Object.keys(c).length > 0, { message: '바꿀 내용이 하나 이상 있어야 합니다' })
      .refine((c) => !(c.start && c.shift_min !== undefined), { message: 'start와 shift_min은 함께 쓸 수 없습니다' })
      .refine((c) => !(c.end && c.duration_min), { message: 'end와 duration_min은 함께 쓸 수 없습니다' }),
    scope: ScopeSchema.optional(),
    utterance: z.string().max(200),
  })
  .strict();

export const PrepareDeleteInput = z
  .object({
    target: TargetSchema,
    scope: ScopeSchema.optional(),
  })
  .strict();

export const CONFIRM_TOKEN_PATTERN = /^ct_[A-Za-z0-9_-]{22}$/;

export const ConfirmInput = z.object({ confirm_token: z.string().regex(CONFIRM_TOKEN_PATTERN) }).strict();

export const UndoLastInput = z.object({}).strict();

export type GetContextInput = z.infer<typeof GetContextInput>;
export type UpdateRulesInput = z.infer<typeof UpdateRulesInput>;
export type ListEventsInput = z.infer<typeof ListEventsInput>;
export type FindFreeTimeInput = z.infer<typeof FindFreeTimeInput>;
export type ConvertLunarInput = z.infer<typeof ConvertLunarInput>;
export type PrepareEventInput = z.infer<typeof PrepareEventInput>;
export type PrepareUpdateInput = z.infer<typeof PrepareUpdateInput>;
export type PrepareDeleteInput = z.infer<typeof PrepareDeleteInput>;
export type ConfirmInput = z.infer<typeof ConfirmInput>;
export type UndoLastInput = z.infer<typeof UndoLastInput>;
export type Target = z.infer<typeof TargetSchema>;
