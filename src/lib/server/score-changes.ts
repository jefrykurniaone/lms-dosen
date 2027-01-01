import { and, desc, eq, sql, type Placeholder, type SQL } from 'drizzle-orm';
import { displayName } from '#lib/display-name.ts';
import { validationFailed } from '#lib/server/api-error.ts';
import { getDb } from '#lib/server/db/client.ts';
import { scoreChanges, type ScoreChangeCause } from '#lib/server/db/grading-schema.ts';
import { enrollments, users } from '#lib/server/db/schema.ts';
import { studentNotFound, type ScoreTarget } from '#lib/server/section-scores.ts';

export type ScoreChangeOrigin = {
	cause: ScoreChangeCause | Placeholder;
	changedBy: string | Placeholder;
	changedAt: number | Placeholder;
};

export type ScoreChangeView = {
	assessmentId: string;
	cause: ScoreChangeCause;
	oldValue: number | null;
	newValue: number | null;
	changedAt: string;
	changedBy: { name: string };
};

const STUDENT_FIELD = 'studentId';

export function recordChanges(
	{ assessmentId, sectionId }: ScoreTarget,
	{ cause, changedBy, changedAt }: ScoreChangeOrigin,
	studentScores: SQL
) {
	const isOfStudent = sql`${eq(scoreChanges.sectionId, sectionId)} and ${scoreChanges.studentId} = scored.student_id`;
	const latest = sql`(select max(${scoreChanges.changedAt}) from ${scoreChanges} where ${isOfStudent})`;
	return getDb()
		.insert(scoreChanges)
		.select(
			sql`select lower(hex(randomblob(16))), ${assessmentId}, ${sectionId}, scored.student_id, ${cause}, scored.old_value, scored.new_value, ${changedBy}, max(${changedAt}, coalesce(${latest}, 0)) from (${studentScores}) as scored where scored.old_value is not scored.new_value`
		);
}

export function readChangedStudent(query: URLSearchParams): string {
	const studentId = query.get(STUDENT_FIELD);
	if (studentId) return studentId;
	throw validationFailed([{ field: STUDENT_FIELD, code: 'required' }]);
}

export async function listScoreChanges(
	sectionId: string,
	studentId: string
): Promise<ScoreChangeView[]> {
	const db = getDb();
	const [enrollment] = await db
		.select({ id: enrollments.id })
		.from(enrollments)
		.where(and(eq(enrollments.sectionId, sectionId), eq(enrollments.studentId, studentId)));
	if (!enrollment) throw studentNotFound();
	const { name, titlePrefix, titleSuffix } = users;
	const { assessmentId, cause, oldValue, newValue, changedAt } = scoreChanges;
	const rows = await db
		.select({
			change: { assessmentId, cause, oldValue, newValue, changedAt },
			editor: { name, titlePrefix, titleSuffix }
		})
		.from(scoreChanges)
		.innerJoin(users, eq(users.id, scoreChanges.changedBy))
		.where(and(eq(scoreChanges.sectionId, sectionId), eq(scoreChanges.studentId, studentId)))
		.orderBy(desc(changedAt), desc(sql`${scoreChanges}.rowid`));
	return rows.map(({ change, editor }) => ({
		...change,
		changedAt: change.changedAt.toISOString(),
		changedBy: { name: displayName(editor) }
	}));
}
