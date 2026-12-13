# Deploy the personal API with Vercel + Neon

1. Push the `feature/personal-video-api` branch to GitHub.
2. In Vercel, import the private GitHub repository and select this branch for the first deployment.
3. Create a Neon PostgreSQL project. Copy its pooled connection string and set it as `DATABASE_URL`.
4. Add these Vercel environment variables for Production (and Preview only if needed):
   - `API_ACCESS_KEY`: generate a random secret at least 32 characters long.
   - `HF_API_KEY`: Higgsfield key in `id:secret` format.
   - `HF_API_BASE_URL`: `https://api.higgsfield.ai`.
   - `DATABASE_URL`: Neon pooled PostgreSQL connection string.
   - `OPEN_HIGGSFIELD_READ_WRITE_TOKEN`: only if you also use the existing studio upload feature.
5. Deploy. The API initializes its database table on first API use.
6. Keep the API key and provider key out of client-side variables (never prefix them with `NEXT_PUBLIC_`).

## Local Windows setup

Install Node.js 22+ and npm. In PowerShell:

```powershell
git clone https://github.com/pandukaCrossrods-cyber/open-higgsfieldAIVideos.git
cd open-higgsfieldAIVideos
git checkout feature/personal-video-api
Copy-Item .env.example .env.local
npm install
npm run dev
```

Edit `.env.local` with the same four server-side variables, then call `http://localhost:3000/api/v1`.

## API smoke test

```powershell
$headers = @{ Authorization = "Bearer $env:API_ACCESS_KEY"; "Content-Type" = "application/json" }
$body = @{
  model = "seedance-2.5"
  prompt = "A cinematic aerial shot of mist rolling over a tropical mountain range at sunrise"
  settings = @{ resolution = "720p"; generateAudio = $true; duration = 5; aspectRatio = "16:9" }
} | ConvertTo-Json -Depth 10
Invoke-RestMethod -Method Post -Uri "$env:BASE_URL/api/v1/videos/generate" -Headers $headers -Body $body
```
