# Only public model files. Run separately from embed.py.
$ErrorActionPreference = "Stop"
$revision = "75de2d55ec2d0b4efc50b3e9ad70dba96a7b2fa2"
$url = "https://huggingface.co/google/siglip2-base-patch16-224/resolve/$revision"
$folder = Join-Path $PSScriptRoot "../../tmp/vision/model"
New-Item -ItemType Directory -Force -Path $folder | Out-Null
$hashes = @{
    "config.json" = "FE8B5FE6D5734360678FD71C11C21E1EA3364BD8598D34295D9206335973FFD7"
    "preprocessor_config.json" = "9B36B57EBAF20F09BF4C22100CCC21877EA6BFE5AEAD0C00C59F8AF8CCEFACFC"
    "tokenizer_config.json" = "14AFE629FE4959B9E0D51E1852B8D9F7AD074F90A1A7125A4FCDD17F06E78FC8"
    "special_tokens_map.json" = "BAEC30EA10906F16ADB8C18AF7A34023002C1746542612B8B41C9F09E1351351"
    "tokenizer.json" = "CB9140FAE3AC5122C972D37ADF83E1248471A38147AD76F8215C8872C6FD8322"
    "tokenizer.model" = "61A7B147390C64585D6C3543DD6FC636906C9AF3865A5548F27F31AEE1D4C8E2"
    "model.safetensors" = "612923381C76EC5A9BED335D1C48827E3F2E506AC31B044B63B2031FADEE6A0B"
}
foreach ($file in $hashes.Keys) {
    $path = Join-Path $folder $file
    if (-not (Test-Path -LiteralPath $path)) {
        curl.exe --fail -L --silent --show-error --retry 3 "$url/$file" --output "$path.part"
        if ($LASTEXITCODE -ne 0) { throw "Download failed for $file" }
        if ((Get-FileHash -Algorithm SHA256 -LiteralPath "$path.part").Hash -ne $hashes[$file]) {
            throw "Unexpected hash for $file"
        }
        Move-Item -LiteralPath "$path.part" -Destination $path
    } elseif ((Get-FileHash -Algorithm SHA256 -LiteralPath $path).Hash -ne $hashes[$file]) {
        throw "Unexpected local file $file"
    }
}
