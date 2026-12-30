CREATE TABLE `courses` (
	`id` text PRIMARY KEY NOT NULL,
	`program_id` text,
	`name` text NOT NULL,
	`name_key` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`program_id`) REFERENCES `programs`(`id`) ON UPDATE no action ON DELETE restrict
);

CREATE UNIQUE INDEX `courses_program_name_unique` ON `courses` (`program_id`,`name_key`);
CREATE UNIQUE INDEX `courses_shared_name_unique` ON `courses` (`name_key`) WHERE "courses"."program_id" is null;
CREATE TABLE `enrollments` (
	`id` text PRIMARY KEY NOT NULL,
	`section_id` text NOT NULL,
	`student_id` text NOT NULL,
	`status` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`section_id`) REFERENCES `sections`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`student_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "enrollments_status_check" CHECK("enrollments"."status" in ('active', 'removed'))
);

CREATE UNIQUE INDEX `enrollments_section_student_unique` ON `enrollments` (`section_id`,`student_id`);
CREATE INDEX `enrollments_student_id_idx` ON `enrollments` (`student_id`);
CREATE TABLE `programs` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`name_key` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);

CREATE UNIQUE INDEX `programs_name_key_unique` ON `programs` (`name_key`);
CREATE TABLE `sections` (
	`id` text PRIMARY KEY NOT NULL,
	`lecturer_id` text NOT NULL,
	`course_id` text NOT NULL,
	`program_id` text NOT NULL,
	`term_id` text NOT NULL,
	`name` text NOT NULL,
	`name_key` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`lecturer_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`course_id`) REFERENCES `courses`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`program_id`) REFERENCES `programs`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`term_id`) REFERENCES `terms`(`id`) ON UPDATE no action ON DELETE restrict
);

CREATE UNIQUE INDEX `sections_lecturer_identity_unique` ON `sections` (`lecturer_id`,`term_id`,`course_id`,`program_id`,`name_key`);
CREATE INDEX `sections_course_id_idx` ON `sections` (`course_id`);
CREATE INDEX `sections_program_id_idx` ON `sections` (`program_id`);
CREATE INDEX `sections_term_id_idx` ON `sections` (`term_id`);
CREATE TABLE `terms` (
	`id` text PRIMARY KEY NOT NULL,
	`start_year` integer NOT NULL,
	`parity` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "terms_parity_check" CHECK("terms"."parity" in ('odd', 'even'))
);

CREATE UNIQUE INDEX `terms_year_parity_unique` ON `terms` (`start_year`,`parity`);