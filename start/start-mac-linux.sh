#!/usr/bin/env bash
set -e

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

echo
echo "=== 简化广州中考公办高中录取模拟系统 ==="
echo "项目目录：$ROOT"
echo

if ! command -v java >/dev/null 2>&1; then
  echo "[错误] 未找到 Java，请安装 JDK 17 或更高版本。"
  exit 1
fi
if ! command -v mvn >/dev/null 2>&1; then
  echo "[错误] 未找到 Maven，请安装 Maven 3.9+。"
  exit 1
fi

echo "Java：$(java -version 2>&1 | head -n 1)"
echo "Maven：$(mvn -v 2>&1 | head -n 1)"
echo

DB_USERNAME="${DB_USERNAME:-root}"
DB_NAME="${DB_NAME:-gz_admission}"
DB_HOST="${DB_HOST:-localhost}"
DB_PORT="${DB_PORT:-3306}"

if [ -z "${DB_PASSWORD:-}" ]; then
  read -r -s -p "请输入 MySQL 密码（没有密码直接回车）：" DB_PASSWORD
  echo
  export DB_PASSWORD
fi

if command -v mysql >/dev/null 2>&1; then
  echo "正在检查数据库 $DB_NAME ..."
  if MYSQL_PWD="$DB_PASSWORD" mysql -h "$DB_HOST" -P "$DB_PORT" -u "$DB_USERNAME" \
      -e "CREATE DATABASE IF NOT EXISTS $DB_NAME DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;"; then
    echo "数据库已就绪。"
  else
    echo "[警告] 自动建库失败，请确认 MySQL 已启动且账号密码正确。"
    echo "       也可以手动执行：CREATE DATABASE IF NOT EXISTS $DB_NAME DEFAULT CHARACTER SET utf8mb4;"
  fi
else
  echo "[提示] 未找到 mysql 命令，跳过自动建库。请先手动创建数据库 $DB_NAME。"
fi

echo
echo "正在构建并启动，首次运行需要下载依赖，请耐心等待..."
echo "启动成功后访问：http://localhost:8080"
echo "停止服务：按 Ctrl+C"
echo

mvn -q -DskipTests package
exec java -jar target/admission-sim-*.jar
