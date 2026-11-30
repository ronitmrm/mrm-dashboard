-- HR can issue an Increment Letter confirming an employee's March salary revision.
ALTER TABLE recruitment.employment_letters
  DROP CONSTRAINT employment_letters_letter_type_check,
  ADD CONSTRAINT employment_letters_letter_type_check
    CHECK (letter_type IN ('offer', 'appointment', 'experience', 'relieving', 'increment'));
