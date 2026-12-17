# 导航站自动更新

本目录用于已有的 Linux Compose 实例。首次自建站点请看根目录 README。
部署脚本与定时器单独安装，后续镜像更新只替换 `nav`，保留主机配置和数据目录。

## 安装

确认 Docker Compose 支持 `--wait`，root 能拉取 GHCR 镜像，并按实际目录核对
`project-nav.service` 的 `WorkingDirectory`。该目录需要已有的 `.env`、
`data/nav.sqlite` 和 `compose.server.yml`。服务名为 `nav`，使用本地标签
`personal-bookmark-nav:latest`，挂载 `./data:/app/data`，只监听 `127.0.0.1:8096`。

从仓库根目录以 root 执行。脚本或单元文件变更后需要重新安装。

```bash
install -Dm755 deploy/deploy.sh /usr/local/lib/project-nav/deploy.sh
install -m644 deploy/project-nav.{service,timer} /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now project-nav.timer
systemctl start project-nav.service
journalctl -u project-nav.service -n 30
```

## 更新与恢复

镜像 ID 未变时不重启。新版本会先保留 `personal-bookmark-nav:previous`，
停服打包完整数据目录到 `/var/lib/project-nav/previous.tar.gz`，再启动新镜像。
备份只保留最近一次，请另做长期备份。成功后工作目录的 `.deployed-revision` 记录完整提交号。
主机旧源码不会自动更新，手动启动时沿用 `--no-build --pull never`。

拉取失败会保留运行中的实例并在下次检查时重试。切换或健康检查失败会尝试恢复之前的镜像，
并在 `/var/lib/project-nav/failed` 记录失败镜像 ID。新镜像会自动尝试。
修复故障后如需重试同一镜像，可将该文件改名，再启动 `project-nav.service`。
脚本不会自动覆盖数据，涉及不兼容数据库变更时需要单独安排迁移与恢复。

手动退回上一版时，先暂停定时器，确认更新任务已经结束，再在服务工作目录执行以下命令。

```bash
systemctl disable --now project-nav.timer
systemctl status project-nav.service
docker tag personal-bookmark-nav:previous personal-bookmark-nav:latest
docker compose -f compose.server.yml up -d --no-build --pull never --wait nav
docker inspect nav --format '{{.Image}} {{.State.Health.Status}}'
```

手动回退后以运行中的镜像为准。确认 `latest` 已修复后再执行
`systemctl enable --now project-nav.timer` 恢复自动更新。
