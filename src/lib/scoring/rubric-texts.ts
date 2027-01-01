import type { m } from '#lib/paraglide/messages.js';

export type RubricText = { name: string; criterion: string };

export function rubricTexts(messages: typeof m): RubricText[] {
	return [
		{
			name: messages.grading_rubric_very_poor(),
			criterion: messages.grading_rubric_very_poor_criterion()
		},
		{ name: messages.grading_rubric_poor(), criterion: messages.grading_rubric_poor_criterion() },
		{ name: messages.grading_rubric_fair(), criterion: messages.grading_rubric_fair_criterion() },
		{ name: messages.grading_rubric_good(), criterion: messages.grading_rubric_good_criterion() },
		{
			name: messages.grading_rubric_very_good(),
			criterion: messages.grading_rubric_very_good_criterion()
		}
	];
}
