﻿﻿$ErrorActionPreference = "Continue"

$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

Write-Host ""
Write-Host "=== 简化广州中考公办高中录取模拟系统 ===" -ForegroundColor Cyan
Write-Host "项目目录：$root"
Write-Host ""

function Fail($message) {
    Write-Host "[错误] $message" -ForegroundColor Red
    exit 1
}

# ---------- 环境检查 ----------
if (-not (Get-Command java -ErrorAction SilentlyContinue)) {
    Fail "未找到 Java。请先安装 JDK 17 或更高版本，并把 java 加入 PATH。"
}
if (-not (Get-Command mvn -ErrorAction SilentlyContinue)) {
    Fail "未找到 Maven。请先安装 Maven 3.9+，并把 mvn 加入 PATH。"
}

$javaLine = ((& java -version 2>&1 | Out-String).Trim() -split "`r?`n")[0]
Write-Host "Java：$javaLine"
$mvnLine = ((& mvn -v 2>&1 | Out-String).Trim() -split "`r?`n")[0]
Write-Host "Maven：$mvnLine"
Write-Host ""

# ---------- 数据库连接参数 ----------
if (-not $env:DB_USERNAME) { $env:DB_USERNAME = "root" }
if (-not $env:DB_NAME) { $env:DB_NAME = "gz_admission" }
$dbHost = if ($env:DB_HOST) { $env:DB_HOST } else { "localhost" }
$dbPort = if ($env:DB_PORT) { $env:DB_PORT } else { "3306" }

if (-not $env:DB_PASSWORD) {
    Write-Host "请输入 MySQL 密码（没有密码直接回车）：" -NoNewline
    $secure = Read-Host -AsSecureString
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try {
        $env:DB_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)
    } finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
    }
}

# ---------- 自动创建数据库 ----------
if (Get-Command mysql -ErrorAction SilentlyContinue) {
    Write-Host "正在检查数据库 $($env:DB_NAME) ..."
    $oldPwd = $env:MYSQL_PWD
    $env:MYSQL_PWD = $env:DB_PASSWORD
    try {
        & mysql -h $dbHost -P $dbPort -u $env:DB_USERNAME `
            -e "CREATE DATABASE IF NOT EXISTS $($env:DB_NAME) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;"
        if ($LASTEXITCODE -ne 0) {
            Write-Host "[警告] 无法自动创建数据库。请确认 MySQL 已启动、账号密码正确。" -ForegroundColor Yellow
            Write-Host "       也可以手动执行：CREATE DATABASE IF NOT EXISTS $($env:DB_NAME) DEFAULT CHARACTER SET utf8mb4;" -ForegroundColor Yellow
        } else {
            Write-Host "数据库已就绪。" -ForegroundColor Green
        }
    } catch {
        Write-Host "[警告] 调用 mysql 客户端失败：$_" -ForegroundColor Yellow
    } finally {
        $env:MYSQL_PWD = $oldPwd
    }
} else {
    Write-Host "[提示] 未找到 mysql 命令，跳过自动建库。" -ForegroundColor Yellow
    Write-Host "       请先在 MySQL 中创建数据库 $($env:DB_NAME)，表结构会在应用启动时自动创建。" -ForegroundColor Yellow
}

Write-Host ""
Write-Host "正在构建并启动，首次运行需要下载依赖，请耐心等待..." -ForegroundColor Cyan
Write-Host "启动成功后访问：http://localhost:8080" -ForegroundColor Green
Write-Host "停止服务：在本窗口按 Ctrl+C" -ForegroundColor Green
Write-Host ""

& mvn -q -DskipTests package
if ($LASTEXITCODE -ne 0) {
    Fail "构建失败，请检查上面的 Maven 输出。"
}

$jar = Get-ChildItem "target\admission-sim-*.jar" |
    Where-Object { $_.Name -notlike "*.original" } |
    Select-Object -First 1
if (-not $jar) {
    Fail "未找到打包后的 jar，请手动执行 mvn package 查看错误。"
}

Write-Host "启动：$($jar.Name)" -ForegroundColor Cyan
& java -jar $jar.FullName
