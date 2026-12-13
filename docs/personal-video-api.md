# Personal Video Generation API

All endpoints are hosted by this Next.js application. Send your private API key in the `Authorization: Bearer <API_ACCESS_KEY>` header. The API key and Higgsfield key must never be placed in browser code.

## Configuration

Set these server environment variables:

- `API_ACCESS_KEY`: a random secret of at least 32 characters. This authenticates calls to your personal API.
- `HF_API_KEY`: your complete Higgsfield API credential in `id:secret` format.
- `HF_API_BASE_URL`: `https://api.higgsfield.ai`.
- `DATABASE_URL`: Neon PostgreSQL pooled connection string.

The API creates its `personal_video_api_jobs` table automatically on first use.

## Endpoints

- `GET /api/v1/videos/generate`: list available video models and their settings.
- `POST /api/v1/videos/generate`: submit a generation request.
- `GET /api/v1/videos/{id}`: refresh and return a job's status and output.
- `GET /api/v1/videos?limit=20`: list recent jobs (1–100).
- `POST /api/v1/videos/{id}/cancel`: ask Higgsfield to cancel an eligible queued request.

## Generate a video

```bash
curl -X POST "$BASE_URL/api/v1/videos/generate" \
  -H "Authorization: Bearer $API_ACCESS_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "seedance-2.5",
    "prompt": "A cinematic tracking shot along a sunlit coastal road",
    "settings": {
      "resolution": "720p",
      "generateAudio": true,
      "duration": 5,
      "aspectRatio": "16:9"
    }
  }'
```

The `model` value is an application catalogue ID. Call the model-list endpoint for the currently included video model IDs and settings. Settings are model-specific. Media inputs can be supplied as public URLs:

```json
{
  "media": {
    "start": [{ "url": "https://your-host.example/start-frame.png" }],
    "end": [{ "url": "https://your-host.example/end-frame.png" }]
  }
}
```

The response is asynchronous and returns an application job `id`, provider `request_id`, and `status_url`. Poll the status URL until `completed`, `failed`, `nsfw` or `canceled`. Completed video output is returned as `output.video.url`.

## Important

- Higgsfield model request schemas and endpoint availability vary by model. This API reuses the repository's existing model mappings; validate the chosen model's current official schema before production use.
- Higgsfield output URLs are temporary (at least seven days according to its API help guidance). Download completed assets to durable storage if you need long-term retention.
- Cancellation is provider-side and only succeeds when Higgsfield considers a request eligible (typically queued).
- This is a single-owner API. Do not distribute the API key to untrusted users.
