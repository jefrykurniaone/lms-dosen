CREATE TABLE `student_import_batches` (
	`section_id` text NOT NULL,
	`import_id` text NOT NULL,
	`batch_number` integer NOT NULL,
	`claim_id` text NOT NULL,
	`request_hash` text NOT NULL,
	`outcomes` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`section_id`, `import_id`, `batch_number`),
	FOREIGN KEY (`section_id`) REFERENCES `sections`(`id`) ON UPDATE no action ON DELETE cascade
);
