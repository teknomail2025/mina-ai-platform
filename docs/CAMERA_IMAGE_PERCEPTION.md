# Camera and image perception — 20/30

## Implemented in this slice

- Added a separate **Take a photo** action in the tools menu.
- The action opens a hidden file input only after a user click, with `capture="environment"` to prefer the rear camera on supported mobile browsers.
- The captured still image goes through the existing manual attachment flow. Mina receives it only after the user sends the message.
- Only JPEG, PNG, and WEBP are accepted; the existing 8 MiB image limit is enforced.
- Removing an attachment clears the camera input too.
- Added English UI translations and source-contract tests.

## Privacy and operational boundaries

- No camera is opened on page load or in the background.
- No continuous video stream, recording, background capture, or automatic upload is added.
- Browser/OS permission and camera indicators remain in control.
- The captured image is sent to the existing authenticated image-understanding chat path only when Baba presses Send. Existing image-analysis quota and server-side validation remain in force.
- The browser's `capture` hint is not guaranteed to force camera mode on every device; some browsers may show a chooser or file picker.
- The browser camera API requires a secure context (normally HTTPS) and explicit user permission.

## Not yet implemented

- Live camera preview inside Mina.
- Real-time video understanding or object tracking.
- On-device vision inference.
- Android device acceptance test for rear-camera behavior and HEIC handling.
- Dedicated retention/deletion policy for image attachments in chat history.

## Acceptance checks

1. No permission prompt before pressing the camera button.
2. Rear camera is preferred on supported Android devices.
3. Canceling capture leaves no attachment.
4. Captured image remains a draft attachment until the user sends it.
5. Oversized or unsupported image formats are rejected.
6. Removing the draft clears the camera input and attachment.
7. Confirm camera indicator stops after capture and the camera is not held open.

This is a user-triggered still-photo capture slice, not full camera perception.
