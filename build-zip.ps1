$ErrorActionPreference = "Stop"
npm install
npm run build:chrome
Compress-Archive -Path dist\chrome\* -DestinationPath dist\sykostracker-chrome-1.6.5.zip -Force
Write-Host "Listo: dist\sykostracker-chrome-1.6.5.zip generado en $(Get-Location)" -ForegroundColor Green
