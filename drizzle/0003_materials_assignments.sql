CREATE TABLE `assignment_attachments` (
	`assignment_id` text NOT NULL,
	`position` integer NOT NULL,
	`file_id` text NOT NULL,
	PRIMARY KEY(`assignment_id`, `position`),
	FOREIGN KEY (`assignment_id`) REFERENCES `assignments`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`file_id`) REFERENCES `files`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "assignment_attachments_position_check" CHECK("assignment_attachments"."position" between 0 and 2)
);

CREATE UNIQUE INDEX `assignment_attachments_file_id_unique` ON `assignment_attachments` (`file_id`);
CREATE TABLE `assignment_group_members` (
	`assignment_id` text NOT NULL,
	`student_id` text NOT NULL,
	`group_id` text NOT NULL,
	PRIMARY KEY(`assignment_id`, `student_id`),
	FOREIGN KEY (`student_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`group_id`,`assignment_id`) REFERENCES `assignment_groups`(`id`,`assignment_id`) ON UPDATE no action ON DELETE cascade
);

CREATE INDEX `assignment_group_members_group_id_idx` ON `assignment_group_members` (`group_id`);
CREATE TABLE `assignment_groups` (
	`id` text PRIMARY KEY NOT NULL,
	`assignment_id` text NOT NULL,
	`name` text NOT NULL,
	`name_key` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`assignment_id`) REFERENCES `assignments`(`id`) ON UPDATE no action ON DELETE restrict
);

CREATE UNIQUE INDEX `assignment_groups_id_assignment_unique` ON `assignment_groups` (`id`,`assignment_id`);
CREATE UNIQUE INDEX `assignment_groups_assignment_name_unique` ON `assignment_groups` (`assignment_id`,`name_key`);
CREATE TABLE `assignments` (
	`id` text PRIMARY KEY NOT NULL,
	`section_id` text NOT NULL,
	`title` text NOT NULL,
	`instructions` text NOT NULL,
	`kind` text NOT NULL,
	`due_at` integer NOT NULL,
	`closed_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`section_id`) REFERENCES `sections`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "assignments_kind_check" CHECK("assignments"."kind" in ('individual', 'group'))
);

CREATE INDEX `assignments_section_id_idx` ON `assignments` (`section_id`);
CREATE TABLE `file_upload_counts` (
	`user_id` text NOT NULL,
	`day` text NOT NULL,
	`uploads` integer NOT NULL,
	PRIMARY KEY(`user_id`, `day`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);

CREATE TABLE `files` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`format` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`state` text NOT NULL,
	`uploaded_by` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`uploaded_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "files_format_check" CHECK("files"."format" in ('pdf', 'ppt', 'pptx', 'doc', 'docx')),
	CONSTRAINT "files_size_check" CHECK("files"."size_bytes" > 0),
	CONSTRAINT "files_state_check" CHECK("files"."state" in ('reserved', 'stored', 'attached', 'deleting'))
);

CREATE INDEX `files_state_created_at_idx` ON `files` (`state`,`created_at`);
CREATE TABLE `materials` (
	`id` text PRIMARY KEY NOT NULL,
	`section_id` text NOT NULL,
	`title` text NOT NULL,
	`position` integer NOT NULL,
	`file_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`section_id`) REFERENCES `sections`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`file_id`) REFERENCES `files`(`id`) ON UPDATE no action ON DELETE restrict
);

CREATE INDEX `materials_section_id_idx` ON `materials` (`section_id`);
CREATE INDEX `materials_file_id_idx` ON `materials` (`file_id`);
CREATE TABLE `submission_items` (
	`submission_id` text NOT NULL,
	`position` integer NOT NULL,
	`file_id` text,
	`url` text,
	PRIMARY KEY(`submission_id`, `position`),
	FOREIGN KEY (`submission_id`) REFERENCES `submissions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`file_id`) REFERENCES `files`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "submission_items_position_check" CHECK("submission_items"."position" between 0 and 2),
	CONSTRAINT "submission_items_content_check" CHECK(("submission_items"."file_id" is null) <> ("submission_items"."url" is null))
);

CREATE UNIQUE INDEX `submission_items_file_id_unique` ON `submission_items` (`file_id`);
CREATE TABLE `submissions` (
	`id` text PRIMARY KEY NOT NULL,
	`assignment_id` text NOT NULL,
	`student_id` text,
	`group_id` text,
	`submitted_by` text NOT NULL,
	`submitted_at` integer NOT NULL,
	`revision` integer NOT NULL,
	FOREIGN KEY (`assignment_id`) REFERENCES `assignments`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`student_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`submitted_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`group_id`,`assignment_id`) REFERENCES `assignment_groups`(`id`,`assignment_id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "submissions_owner_check" CHECK(("submissions"."student_id" is null) <> ("submissions"."group_id" is null))
);

CREATE UNIQUE INDEX `submissions_group_id_unique` ON `submissions` (`group_id`);
CREATE UNIQUE INDEX `submissions_assignment_student_unique` ON `submissions` (`assignment_id`,`student_id`);