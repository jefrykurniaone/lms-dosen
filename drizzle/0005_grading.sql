CREATE TABLE `assessment_links` (
	`assessment_id` text NOT NULL,
	`section_id` text NOT NULL,
	`assignment_id` text NOT NULL,
	PRIMARY KEY(`assessment_id`, `section_id`),
	FOREIGN KEY (`assessment_id`) REFERENCES `assessments`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`section_id`) REFERENCES `sections`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`assignment_id`) REFERENCES `assignments`(`id`) ON UPDATE no action ON DELETE cascade
);

CREATE UNIQUE INDEX `assessment_links_assignment_id_unique` ON `assessment_links` (`assignment_id`);
CREATE INDEX `assessment_links_section_id_idx` ON `assessment_links` (`section_id`);
CREATE TABLE `assessments` (
	`id` text PRIMARY KEY NOT NULL,
	`scheme_id` text NOT NULL,
	`component_id` text NOT NULL,
	`name` text NOT NULL,
	`name_key` text NOT NULL,
	`has_rubric` integer NOT NULL,
	`position` integer NOT NULL,
	`published_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`scheme_id`) REFERENCES `grading_schemes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`component_id`,`scheme_id`) REFERENCES `grading_components`(`id`,`scheme_id`) ON UPDATE no action ON DELETE no action
);

CREATE UNIQUE INDEX `assessments_scheme_name_unique` ON `assessments` (`scheme_id`,`name_key`);
CREATE INDEX `assessments_component_id_idx` ON `assessments` (`component_id`);
CREATE TABLE `grading_components` (
	`id` text PRIMARY KEY NOT NULL,
	`scheme_id` text NOT NULL,
	`name` text NOT NULL,
	`weight` integer NOT NULL,
	`position` integer NOT NULL,
	FOREIGN KEY (`scheme_id`) REFERENCES `grading_schemes`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "grading_components_weight_check" CHECK("grading_components"."weight" between 1 and 10000)
);

CREATE UNIQUE INDEX `grading_components_id_scheme_unique` ON `grading_components` (`id`,`scheme_id`);
CREATE INDEX `grading_components_scheme_id_idx` ON `grading_components` (`scheme_id`);
CREATE TABLE `grading_schemes` (
	`id` text PRIMARY KEY NOT NULL,
	`lecturer_id` text NOT NULL,
	`course_id` text NOT NULL,
	`program_id` text NOT NULL,
	`term_id` text NOT NULL,
	`revision` integer NOT NULL,
	`rubric_minimums` text NOT NULL,
	`letter_grades` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`lecturer_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`course_id`) REFERENCES `courses`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`program_id`) REFERENCES `programs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`term_id`) REFERENCES `terms`(`id`) ON UPDATE no action ON DELETE cascade
);

CREATE UNIQUE INDEX `grading_schemes_identity_unique` ON `grading_schemes` (`lecturer_id`,`course_id`,`program_id`,`term_id`);
CREATE INDEX `grading_schemes_course_id_idx` ON `grading_schemes` (`course_id`);
CREATE INDEX `grading_schemes_program_id_idx` ON `grading_schemes` (`program_id`);
CREATE INDEX `grading_schemes_term_id_idx` ON `grading_schemes` (`term_id`);
CREATE TABLE `group_scores` (
	`assessment_id` text NOT NULL,
	`section_id` text NOT NULL,
	`group_id` text NOT NULL,
	`value` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`assessment_id`, `group_id`),
	FOREIGN KEY (`assessment_id`) REFERENCES `assessments`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`section_id`) REFERENCES `sections`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`group_id`) REFERENCES `assignment_groups`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "group_scores_value_check" CHECK("group_scores"."value" between 0 and 10000)
);

CREATE INDEX `group_scores_section_id_idx` ON `group_scores` (`section_id`);
CREATE INDEX `group_scores_group_id_idx` ON `group_scores` (`group_id`);
CREATE TABLE `score_changes` (
	`id` text PRIMARY KEY NOT NULL,
	`assessment_id` text NOT NULL,
	`section_id` text NOT NULL,
	`student_id` text NOT NULL,
	`cause` text NOT NULL,
	`old_value` integer,
	`new_value` integer,
	`changed_by` text NOT NULL,
	`changed_at` integer NOT NULL,
	FOREIGN KEY (`assessment_id`) REFERENCES `assessments`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`changed_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`section_id`,`student_id`) REFERENCES `enrollments`(`section_id`,`student_id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "score_changes_cause_check" CHECK("score_changes"."cause" in ('typed', 'group_score', 'override_removed', 'group_changed', 'zero_fill'))
);

CREATE INDEX `score_changes_section_student_changed_at_idx` ON `score_changes` (`section_id`,`student_id`,`changed_at`);
CREATE INDEX `score_changes_assessment_id_idx` ON `score_changes` (`assessment_id`);
CREATE TABLE `scores` (
	`assessment_id` text NOT NULL,
	`section_id` text NOT NULL,
	`student_id` text NOT NULL,
	`value` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`assessment_id`, `section_id`, `student_id`),
	FOREIGN KEY (`assessment_id`) REFERENCES `assessments`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`section_id`,`student_id`) REFERENCES `enrollments`(`section_id`,`student_id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "scores_value_check" CHECK("scores"."value" between 0 and 10000)
);

CREATE INDEX `scores_section_student_idx` ON `scores` (`section_id`,`student_id`);