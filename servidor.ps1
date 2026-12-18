# Servidor local minimo para o jogo (sem instalar nada).
# O Stockfish roda em um Web Worker, que o navegador bloqueia quando o
# arquivo e aberto direto do disco (file://). Por isso servimos via http.
param([int]$Port = 8777, [switch]$NoBrowser)

$root = $PSScriptRoot
$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://localhost:$Port/")
try { $listener.Start() } catch {
    Write-Host "Nao foi possivel abrir a porta $Port. Talvez o jogo ja esteja aberto." -ForegroundColor Yellow
    if (-not $NoBrowser) { Start-Process "http://localhost:$Port/" }
    exit
}

$mime = @{
    '.html' = 'text/html; charset=utf-8'; '.js' = 'text/javascript; charset=utf-8'
    '.css' = 'text/css; charset=utf-8'; '.svg' = 'image/svg+xml'; '.wasm' = 'application/wasm'
    '.json' = 'application/json'; '.png' = 'image/png'; '.ico' = 'image/x-icon'
    '.mp3' = 'audio/mpeg'; '.ogg' = 'audio/ogg'; '.woff2' = 'font/woff2'; '.txt' = 'text/plain; charset=utf-8'
}

Write-Host ""
Write-Host "  XADREZ ARCANO rodando em http://localhost:$Port/" -ForegroundColor Cyan
Write-Host "  Feche esta janela para encerrar o jogo."
Write-Host ""
if (-not $NoBrowser) { Start-Process "http://localhost:$Port/" }

while ($listener.IsListening) {
    $ctx = $listener.GetContext()
    $res = $ctx.Response
    try {
        $path = [Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath)
        if ($path -eq '/') { $path = '/index.html' }
        $file = [System.IO.Path]::GetFullPath((Join-Path $root $path.TrimStart('/')))
        if (-not $file.StartsWith($root) -or -not (Test-Path $file -PathType Leaf)) {
            $res.StatusCode = 404
        } else {
            $ext = [System.IO.Path]::GetExtension($file).ToLower()
            $res.ContentType = if ($mime.ContainsKey($ext)) { $mime[$ext] } else { 'application/octet-stream' }
            $res.Headers.Add('Cache-Control', 'no-cache')
            $bytes = [System.IO.File]::ReadAllBytes($file)
            $res.ContentLength64 = $bytes.Length
            $res.OutputStream.Write($bytes, 0, $bytes.Length)
        }
    } catch { $res.StatusCode = 500 }
    finally { $res.Close() }
}
