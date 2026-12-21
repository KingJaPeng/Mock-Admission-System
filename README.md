# 简化广州中考公办高中录取模拟系统

软件系统开发实践课程设计。严格按任务书的简化规则实现，用于教学模拟，不复现现实全部政策。

## 技术栈

| 层次 | 选型 | 说明 |
|---|---|---|
| 后端 | Spring Boot 3.3 + Java 17 | REST API、事务、服务端校验 |
| 数据库 | MySQL 8 / 9 | 9 张业务表 + 2 个校验视图，脚本见 `src/main/resources/schema.sql` |
| 数据访问 | Spring JDBC（JdbcTemplate） | SQL 显式可控，便于核对投档结果 |
| 前端 | 原生 HTML/CSS/JavaScript | 由 Spring Boot 托管，无前端构建步骤 |
| 测试 | JUnit 5 | 13 个必测场景 + 小数据集人工预期 |

## 目录结构

```
admission-sim/
├─ pom.xml
├─ src/main/java/com/gzadmission/
│  ├─ engine/        投档引擎、结果模型、数据版本
│  ├─ model/         数据集 DTO
│  ├─ repo/          JdbcTemplate 持久化
│  ├─ service/       校验、运行编排、预测试
│  └─ web/           REST 控制器
├─ src/main/resources/
│  ├─ application.yml
│  ├─ schema.sql     MySQL 初始化脚本（应用启动时自动执行）
│  └─ static/        前端页面与脚本
└─ src/test/java/    JUnit 测试
```

### 根目录前端原型文件

根目录下的以下文件是课程早期的浏览器独立原型，保留用于规则对照与离线演示；当前运行的 Spring Boot 版本使用 `src/main/resources/static/` 下的实现。

| 文件 | 说明 |
|---|---|
| `app.js` | 浏览器工作台交互：标签页、数据编辑、投档操作、查询统计与案例展示 |
| `db.js` | 浏览器内存数据集、localStorage 持久化、JSON 导入导出与基础校验 |
| `engine.js` | JavaScript 版投档引擎：批次 → 梯度 → 志愿 → 分数 → 同分排序，并检查 5 条硬约束 |
| `generator.js` | 可复现虚构数据生成器：同一随机种子生成完全相同的学校、考生、计划与志愿 |
| `style.css` | 浏览器原型页面的主题变量与布局样式 |
| `test.js` | 13 个必测场景与 5 条硬约束的人工预期测试套件 |

## 环境要求

- JDK 17+
- Maven 3.9+
- MySQL 8.0+（本机开发使用 MySQL 9.2）

## 一键启动（推荐）

克隆仓库后，进入项目根目录：

```powershell
git clone git@github.com:KingJaPeng/Mock-Admission-System.git admission-sim
cd admission-sim
```

**Windows**：双击 `start\start-windows.bat`，按提示输入 MySQL 密码即可。脚本会自动检查 Java/Maven、创建 `gz_admission` 数据库并启动服务，成功后访问 <http://localhost:8080>。

**macOS / Linux**：

```bash
chmod +x start/start-mac-linux.sh
./start/start-mac-linux.sh
```

脚本只读取环境变量 `DB_USERNAME`、`DB_PASSWORD`、`DB_HOST`、`DB_PORT`、`DB_NAME`，不会把密码写入任何文件。按 `Ctrl+C` 停止服务。

## 手动启动

1. 创建数据库（只需一次）：

```sql
CREATE DATABASE IF NOT EXISTS gz_admission
  DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
```

2. 设置数据库口令（不要把真实口令写入仓库）：

```powershell
$env:DB_PASSWORD = "你的MySQL口令"
# 可选：$env:DB_USERNAME / $env:DB_HOST / $env:DB_PORT / $env:DB_NAME
```

3. 启动：

```powershell
mvn -DskipTests package
java -jar target\admission-sim-1.0.0.jar
```

启动后访问 <http://localhost:8080>。应用会自动执行 `schema.sql` 建表；基础数据通过页面录入或使用“预测试与验收 → 载入小数据集”。

也可以先手动导入表结构：

```powershell
mysql -uroot -p gz_admission < src/main/resources/schema.sql
```

## 自动化测试

```powershell
mvn test
```

- `AdmissionEngineTest` 运行 13 个必测场景，全部通过才算成功。
- `ExcelDataServiceTest` 与 `EditAuthServiceTest` 覆盖 Excel 往返和姓名+数据库密码授权。
- 页面“预测试与验收”调用同一套服务端测试，展示每个场景的人工预期对照。
- 完整测试与验收材料见 `docs/test-report.md`（引擎层 47/47 通过），缺陷记录见 `docs/issues/`（D01、D02 已修复）。
- 引擎层独立验收（无需 MySQL）：`powershell -ExecutionPolicy Bypass -File scripts/test/run-tests.ps1 -Mode engine`。

## 主要功能

- **基础数据管理**：高中、初中、考生、招生计划、自招资格、志愿的单条新增/修改/删除，Excel 导入导出；虚构数据生成器保存随机种子，学校带难度控制线，志愿按学校难度分层并由高到低排列。
- **Excel 导入导出**：导出包含说明、学校、考生、招生计划、自招资格、志愿六个工作表；导入会整体替换基础数据，单表上限 30 万行。
- **编辑授权**：基础数据的新增/修改/删除、Excel 导入和服务端数据生成，需先输入姓名和当前 MySQL 密码；授权 30 分钟有效，密码不写入浏览器存储或日志。
- **服务端校验**：重复编号、非法分数、重复同分序号、重复志愿、无效计划、批次与类别不匹配、计划合计与总计划不一致、计划批次与高中批次不一致、名额分配缺生源初中等；校验不通过会拒绝保存和投档。
- **投档执行**：按批执行或完整运行；展示批次进度、计划余额、结转流水、5 条硬约束检查。
- **结果查询**：按考生、高中、初中、批次、招生计划查询；未录取原因可解释；运行历史可查看该次录取名单、投档日志与结转流水，并支持分页查看全部记录。
- **统计输出**：计划数、录取人数、完成率、未录取人数、分数分布、各计划最低录取分与末位考生，支持分计划统计与录取明细的 Excel 导出。
- **滑档案例**：两个高分滑档案例，仅调整高分考生志愿后重新投档并对照结果。
- **运行快照**：每次运行保存规则参数、数据版本、最后编辑人（`meta.editedBy` 与 `simulation_run.edited_by`）和完整 JSON 数据快照到 `simulation_run`。

## 核心规则

1. 计划切分：总计划 → 自招 10%（仅第三批高中）→ 名额分配 50%（仅第三批高中）→ 剩余为第三批统招；第四批只有统招。
2. 梯度：第 1 梯度 ≥ G₁；之后每档递减 Δ，最后一档截至 L；等于梯度线归入较高档，低于 L 不参与录取。
3. 投档顺序：批次 → 梯度（高到低）→ 志愿序号（1..N）→ 总分降序 → 同分序号升序。不按考生逐个扫描全部志愿。
4. 自主招生：填报 + 资格名单 + 达到计划控制线，按考核排名录取。
5. 名额分配：考生只能竞争所属初中获得的名额，不得跨校挤占。
6. 结转：第一、二批剩余只结转一次到本校第三批统招；第二批先按高中汇总各初中剩余；第三、四批余缺不互转。
7. 统计：最低录取分 = 已录考生总分最小值；末位考生 = 实际录取顺序最后一人，另报总分、志愿序号、同分序号；无人录取显示“无”。

## REST API

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/dataset` | 读取完整数据集 |
| PUT | `/api/dataset` | 校验并整体替换基础数据（需 `X-Edit-Token`） |
| POST | `/api/dataset/validate` | 校验传入或当前数据集 |
| POST | `/api/dataset/generate` | 服务端生成模拟数据（需 `X-Edit-Token`） |
| GET | `/api/dataset/export.xlsx` | 导出基础数据为 Excel 六工作表 |
| POST | `/api/dataset/import.xlsx` | 导入 Excel 并整体替换基础数据（需 `X-Edit-Token`） |
| POST | `/api/auth/edit` | 姓名 + 数据库密码换取 30 分钟编辑令牌 |
| POST | `/api/runs` | 运行投档并保存快照与结果 |
| POST | `/api/runs/preview` | 对传入数据集试算，不写运行历史（案例对照用） |
| GET | `/api/runs` | 运行历史摘要 |
| GET | `/api/runs/{runId}` | 指定运行的录取名单、投档日志与结转流水 |
| GET | `/api/runs/{runId}/status` | 异步运行状态 |
| GET | `/api/runs/{runId}/result` | 异步运行完成后的完整结果 |
| GET | `/api/tests` | 13 个预测试场景结果 |
| GET | `/api/tests/fixture` | 小数据集与人工预期 |
| GET | `/api/health` | 服务与数据库健康检查 |

运行请求示例：

```json
{
  "params": { "year": 2026, "L": 600, "G1": 700, "delta": 40 },
  "maxBatch": 4
}
```

## 已知限制

- 同一高中只在第三或第四批之一设置统招计划。
- 不模拟户籍、区域、加分、退档、放弃录取与补录。
- 名额分配直接录入分配表，不实现资格审核或电脑派位。
- 单条编辑通过“整体替换数据集”事务写库，适合课程数据规模；超大样本建议改为按实体接口增量更新。
- 数据版本哈希在前后端各有一份实现，仅用于标识输入快照，不参与录取计算。
