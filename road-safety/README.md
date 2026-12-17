# 模鉴 · 交通安全与出行

## 启动联网版

Windows 用户双击 **Start-Mojian.cmd**，保留启动窗口。浏览器会打开本机页面。关闭启动窗口或按 Ctrl+C 可停止服务。请将 start.cjs、启动文件和网页保留在一起，源码包中的网页位于 outputs 文件夹。请先解压再运行。

在其他平台或从源码运行时，使用 Node.js 20 或更新版本执行 `node start.cjs`，在浏览器打开终端显示的本机地址。服务仅监听本机 18761 端口，转发香港路线查询。直接打开 Mojian.html 也可以看演示，部分浏览器可能限制联网查询。

## 用红磡站至中环街市体验一次

1. 进入 **出行模拟**，看数据标识和查询时间。绿色“联网查询”代表这次从路线服务取到了结果。点起终点可搜索香港地标，核对区名与门牌后选择。可尝试输入繁体中文或英文。
2. 比较现在、15 分钟后和 30 分钟后出发。切换“更早到达”和“少开一会”，检查预计到达时刻。设置时间预算，查看每条路线的余量。点击“模拟行程”，用同一时间轴比较车辆进度。动画按平均进度绘制，不表示车辆定位。
3. 在 **堵车了怎么办** 中将起点设为当前所在位置，选择原计划隧道与等待时长。系统在总耗时里算上等待。它还比较现在出发的备选耗时差，可用来判断多耽误多久会抵消原路线的时间优势。请在安全停车后操作。
4. 需要比较折返时，展开“模拟合法掉头”，选择已知允许转向的地点，确认现场条件后查看两段行程和额外用时。系统无法核实具体转向、道路方向及临时限制。该估算不参与自动推荐。
5. 可在道路快拍中切换起点、终点及附近镜头。快拍按直线距离匹配，可能拍到附近的另一条道路。用图上的时间与文件更新时间判断时效。
6. 点击“记录选择与反馈”，可填写实际总耗时与现场情况。到 **案例库** 核对行程反馈。它与预警模型的训练集和验收集分开，复核也不会把行程估算转换成车辆冲突标签。使用同一浏览器和同一入口查看记录，本机版、直接打开文件和不同设备各自存储。

## 体验新功能

1. 在出行页拖动“假设额外延误”。橙色区间仅加在选定方案上，取其他方案里总用时最短的一项作比较。默认 10 分钟为可调整的演示假设，范围为 0 至 45 分钟。相同道路也可能一起变慢，手动模拟不改变原始预测、自动排序或实际偏差统计。折返不参与排序。
2. 保存行程后可从案例库补记到达，补记后须重新核对。起终点名称、路线代码、名称、类型和出发档相同且已核对的有效联网记录累计 5 次时，显示历史实际总用时相对原预测的最小和最大偏差。相同查询时刻只计一次。5 次是原型展示门槛，样本量有限，覆盖范围不代表到达概率。
3. 值班页点“对照原因”进入相应案例。反馈中可记录时机是否过早或过晚。时机单独保存，不改变已有风险标签。案例库可筛选“过晚”。
4. 在回归验收中切换单帧和连续 3 帧两种规则，后者在第三个连续达标帧确认。计时窗口从片段第 1 秒至第 5 秒，每 0.1 秒采样。晚报指参考标签为阳性且两版都报警时，候选首次报警更晚。用 M2519 交换基础分，观察双向首报时间，再切到 M2390 比较短暂信号。选 M2050 交换低速状态权重，确认单帧恢复而连续 3 帧仍未恢复。参数交换只在临时副本运行。发布审核仍由独立人工验收集及两人签署决定，晚报用于人工复查。
5. 导出回归报告并单独保留显示的 SHA-256。使用“核验报告”可检查内容，若本机模型、引擎和案例一致，还会重新计算两种规则和全部七个参数的双向实验。报告不包含原始轨迹，复算依赖原输入与审核状态。校验值不能证明签署人身份，也不能排除文件与所附摘要同时被替换。相同模型自检和已知延迟、漏报测试只检查演示代码的部分行为。

本项目参考了 [Modeldiffr 的双向验证](https://github.com/amareshhebbar/modeldiffr/blob/d90bf1b4ad00315dddc8402449796ac2c08fdb7b/src/modeldiffr/interp/causal.py) 和 [对照实验](https://github.com/amareshhebbar/modeldiffr/blob/d90bf1b4ad00315dddc8402449796ac2c08fdb7b/examples/controls.yaml) 的设计。应用直接对道路评分模型逐项换权重，不依赖该工具运行。

## 数据与局限

- 行程数据来自香港特别行政区政府运输署[交通数据分析系统接口说明](https://tdas-api.hkemobility.gov.hk/tdas/specification/TD_TDAS_API_Specifications.pdf)。查询时提交起终点及可选折返点坐标。现在同时查最短时间和最短距离，之后两个时段查最短时间。若服务返回过海隧道备选，也一并比较。时间相同的路线仍可能有不同里程或接驳道路。
- 原地等候将所在位置保持不变，下一时段的行车预测加上等待时间。该比较无法判断实际排队多久会消散。折返推演后段取最近的 15 分钟预测档，超出时限不估算。时间余量反映预计延误，跨时段用时范围展示波动，不能据此计算事故概率或统计置信区间。
- 点搜索时会向[香港政府地址查询服务](https://www.als.gov.hk/)提交关键词。快拍由香港运输署提供，[镜头位置表](https://static.data.gov.hk/td/traffic-snapshot-images/code/Traffic_Camera_Locations_Sc.csv)内置 1,015 个位置。可见页面默认约每 2 分钟获取快拍、每 5 分钟更新路线。查询时间按本机时钟转换为香港时间。断网时仅默认行程有内置示例，取自 2026 年 12 月 17 日 07:50 的查询。无数据的自选行程不会代入示例。
- 逐车预警使用独立的美国历史轨迹或用户导入数据。香港实景不参与车辆识别。系统没有接入道路控制、跨设备同步或线上发布。

## English walkthrough

On Windows, run **Start-Mojian.cmd** and leave the terminal open. For other platforms run **node start.cjs** and open the printed local address. Directly opening Mojian.html also supports offline demonstration.

Start with **出行模拟**. Compare driving time with total time to arrival for the three departure times. In **堵车了怎么办**, select the original crossing and a wait period. Compare the alternatives with the same clock. The green label confirms a network response. The amber label indicates a pending request, missing data or an earlier result. The camera shows a nearby road. The estimates cannot establish the safety of a turn or the time a queue will clear.

1. Open **预警工作台** (alerts) and replay M2519. At 2.7 seconds, the constant-velocity forecast predicts contact in 1.8 seconds. Select **后车减速** to explore a braking scenario.
2. Open **回归验收** (regression review). On 225 historical US-101 clips, the preset candidate cuts false alarms from 14 to 9 but misses two additional close approaches. Select M2050 or M2072 to inspect the first disagreement. Restoring the baseline low-speed weight recovers the alert for M2072 at that frame, while M2050 stays below threshold.
3. In **案例库** (cases), review feedback and assign separate training and evaluation sets. **离线训练** (offline training) builds a candidate. Only a passing candidate with two manual sign-offs can replace the local replay model.

The demo uses a scoring model and a clearance threshold of 4 metres as a proxy for risk. Hong Kong route estimates, road cameras and speed readings are independent of the historical vehicle pairs. All per-vehicle alerts use historical or imported tracks. This research prototype has no connection to road controls.

![Mojian alert workbench showing two vehicles on US-101](workbench.png)

In the journey view, adjust the extra delay slider to test when another option arrives sooner. The assumed delay only affects the chosen option. In the alert workbench, open **对照原因** on M2519. Swapping just the intercept moves the first alert by one second in both directions. On M2390 the gap drops from 1.8 seconds to 0.1 seconds when three consecutive frames are required. **导出报告** saves the comparison. Keep its SHA-256 separately and use **核验报告** to verify the report and recompute it against the same local inputs.

## 快速体验

使用 Edge 或 Chrome 打开 Mojian.html。无需安装服务。轨迹回放、反馈、训练、已有案例评测可断网使用。在“实时路况”中请求香港运输署数据，访问失败时使用带日期的快照。界面右上角的问号可查看计算口径。

1. 在“预警工作台”播放 M2519。第 2.7 秒，两车纵向速度约 59 和 46 km/h。此时按恒速外推，预计 1.80 秒后车身矩形接触。点“逐秒预测”查看位置坐标，点“后车减速”看假设条件变化后的间距。预测接触不表示现场真的发生事故。
2. 先进入“回归验收”，无需填写任何反馈就能比较预设的 V1.0 和 V2.0。点击 M2050 或 M2072 进入差异曲线，从首次分歧帧进入回放。预设候选用于压力测试，训练新候选后将被替代。
3. 在队列中选择报警案例并“填写预警反馈”。对未报警片段可用“补录漏报”，也可在“案例库”判断为正常通过。结果、天气等未核实项保留未知。对无法定性的案例勾选难判断并归档。
4. 在反馈卡下方复核，选择用途或退回修订。同一案例不能跨训练集和验收集。演示流程最少需要四段不同案例，两个集合各含风险、正常两种已复核标签。请勿为了通过审核编造结论。自动化测试使用临时浏览器及测试标签，未写入交付记录。
5. 进入“离线训练”，指定风险类权重生成候选。可再次训练生成修复版本。训练不会改动当前回放模型。回归会在同一组历史轨迹上逐帧比较候选和当前版本。候选产生新增漏报或新增误报、缺少正负样本，或训练反馈被改动，审核会被阻止。
6. 通过检查后，由研发和安全人员填写不同签署人及依据。确认仅切换本浏览器的回放模型。过往发布的验收记录可在“离线训练 → 发布记录”下载。签名用于演示，没有账户认证、权限隔离、生产发布或不可篡改审计。

## 轨迹与路段车速

- 历史回放取自 [美国交通部 NGSIM 数据目录](https://data.transportation.gov/Automobiles/Next-Generation-Simulation-NGSIM-Vehicle-Trajector/8ect-6jqj) 对应的 [US-101 平滑数据项目](https://github.com/Rim-El-Ballouli/NGSIM-US-101-trajectory-dataset-smoothing)。使用 2005 年 6 月 15 日早高峰、窗口 11 的 [07:50–08:05 压缩包](https://github.com/Rim-El-Ballouli/NGSIM-US-101-trajectory-dataset-smoothing/blob/master/smoothed-dataset/window-11/0750_0805_us101_smoothed_11_.zip)。原压缩文件的 SHA-256 为 600a468430974e156d38467a9fb710e6f25d533c2d00eee05338f52a4ec30f06。
- 依据 10 Hz 时间连续性、车道持续性与横向位移筛选，配对目标车道邻车。保留 225 组不重复使用目标车辆的片段，涉及 450 个主分析车辆编号。按片段并入时的实际车道变化分为 74 组匝道合流和 151 组主线并道。14 组有货车参与。背景车辆仅供示意。每段 91 个采样点，跨度 9 秒。内置时间按洛杉矶当日夏令时显示。车头位置折算到车身中心，单位为米。屏幕纵横比例不同，车道和车辆外观均为示意。
- 实时页使用[香港特别行政区政府运输署公开数据](https://data.gov.hk/en-data/dataset/hk-td-sm_4-traffic-data-strategic-major-roads)，具体是[路段平均速度](https://resource.data.one.gov.hk/td/traffic-detectors/irnAvgSpeed-all.xml)和[道路名称表](https://static.data.gov.hk/td/traffic-data-strategic-major-roads/info/speed_segments_info.csv)。仅保留 valid 为 Y 的路段。名称匹配不上时保留路段编号。页面可见时默认每五分钟刷新，显示源时间与延迟。静态快照是 2026 年 12 月 17 日 05:25（香港时间），有 4,482 条有效记录。路段级观测没有逐车坐标，无法直接预警个体汇流冲突。数据由本应用筛选整理，政府部门未对衍生模型背书。

## 预设模型的可复查结果

以并入后 0–3 秒两车最小净距小于 4 米为近距代理标签，225 段中 16 段满足，另有 209 段未满足。预测按 1–5 秒间 41 个时刻的最高分，分值达到 50 记为报警。

| 项目 | V1.0 | V2.0（预设） |
| --- | ---: | ---: |
| 报警 | 21 | 14 |
| 近距命中 | 7 | 5 |
| 近距漏报 | 9 | 11 |
| 非近距误报 | 14 | 9 |
| 对非近距的误报率 | 6.7% | 4.3% |

两个版本有 19 段出现过逐帧分歧。新增漏报 M2050 为匝道合流，首次分歧在 3.5 秒。M2072 为主线并道，首次分歧在 1.2 秒。两段在该帧分值变化最大的一项均为低速状态。只把候选的该项权重还原，M2072 会回到报警一侧，M2050 仍低于阈值。此项实验在副本上运行，不修改模型。

## 使用边界与持久化

该版本是单机研究原型。预设初始参数、4 米代理阈值、50/75 分界及发布最低样本数都只为演示。风险分数未经校准。数据平滑、事后选段、排除极端重叠样本、同一路段与同一时段取样均可能造成偏差。近距并不等于事故或真实冲突。在线评估仍须使用独立时段、新地点、稀有事件和人工真值。当前减速推演只改变后车纵向速度。预测未模拟道路曲率、驾驶意图、交互响应和传感器误差。请勿用于道路控制或现场调度。

反馈、复核、版本和导入轨迹保存在当前浏览器本地。避免隐私窗口、移动文件及清除站点数据。通过“案例库 → 导出案例库”下载 JSON 档案。档案用于审阅和二次开发，应用当前仅支持导入单段轨迹，不提供整库恢复。请勿输入敏感个人资料。用户导入的不同编号轨迹还需人工确认独立性。

## 源码与复现

在仓库的 `road-safety` 目录中执行下列命令。生成器只使用 Node.js 内置模块，已用 Node.js 24 测试。脚本以 UTF-8 保存。无需重下原始数据。

~~~text
node work/make.cjs
node work/check-model.cjs
~~~

使用 Playwright 与 Edge 运行 `node work/check-audit.cjs` 检查报警时间、双向实验、报告复算与改动识别、反馈和窄屏。计时与自检位于 work/timing.js，对照页面位于 work/lab.js 与 work/lab.css，校验和复算位于 work/audit.js。

生成的文件位于 outputs/Mojian.html。work/index.part 是页面主体和样式，engine.js 负责预测、训练与对照，ui.js 包含交互、反馈存储、审核及路况请求。data.json 保存 225 段筛选轨迹，hk.json 保存道路表与快照。要从原压缩包再提取，放置上述压缩包为 work/data.zip，安装 Python、pandas 和 numpy，运行 python -X utf8 work/prepare.py，再重新构建。单段 JSON 字段的示例从工作台“导入轨迹”下载，内置重复轨迹将被拦截。

浏览器功能测试需要 Playwright 与 Microsoft Edge。在同一目录运行 node work/flow.cjs 测试提交、复核、持久化、训练、通过签署、导入与断网回退。运行 node work/reject.cjs 检查新增漏报被阻止、训练标签修订被发现。运行 node work/finalview.cjs 可截图并尝试真实接口。测试使用隔离的临时浏览器环境。

行程页面位于 work/journey.js 和 work/journey.css，镜头位置表和示例分别保存在 work/cameras.json 和 work/route-sample.json。运行 node work/check-journey.cjs 可用可重复的样例测试等待、折返、断网和反馈隔离。运行 node work/check-live.cjs 可通过本机服务检查地址、实景、路线和路段速度，测试需要联网。
