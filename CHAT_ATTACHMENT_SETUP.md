# Tutor chat file attachments

The tutor chat now supports PDF, DOCX, TXT, JPG/JPEG, PNG and WEBP attachments.

## Setup

After replacing the project files, run:

```bash
npm install
npm run db:push
```

The database push creates the `chat_attachments` table.

## Behavior

- One attachment can remain active in a tutoring session until the student removes it or uploads a replacement.
- PDF/DOCX/TXT files are extracted into reference text.
- Images are sent to Groq's multimodal model for visual question analysis.
- Subject-specific tutors still enforce their subject boundary against uploaded material.
- Mathematics uses a low-temperature generation pass plus an independent verification pass. If an image is unclear, the tutor is instructed not to guess.
- Student-facing responses remain natural language; internal JSON is never exposed.

## Groq

Image analysis uses a vision-capable Groq model. Keep image uploads at or below 2.5 MB so the base64 request stays within the provider's current image request limit.
