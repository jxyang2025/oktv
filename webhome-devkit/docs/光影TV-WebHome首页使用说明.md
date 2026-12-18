# 光影TV · WebHome 自定义首页使用说明

本文面向**使用者**，讲如何把「光影TV 专属首页」接入 App 并日常使用。若你是开发者，想写自己的扩展脚本或首页，请先看 [扩展脚本开发指南](../README.md) 和 [应用完整开发文档](应用完整开发文档.md)。

## 一、WebHome 是什么

WebHome 就是把**一个普通网页**设成 App 的首页。网页通过 App 注入的 `fm` SDK 调用原生能力——搜索、播放、最近观看、打开直播/收藏/设置、跨域请求、资源代理等。因此首页既能像网站一样自由排版，又能像原生页面一样操控 App。

在 App 里，WebHome 首页本质上是一条带 `homePage` 字段的 CSP 站点配置：

```json
{
  "key": "guangying_home",
  "name": "光影TV首页",
  "type": 3,
  "api": "csp_Builtin",
  "homePage": "网页地址"
}
```

`type: 3` + `api: "csp_Builtin"` 表示这是一个 WebHome 站点，`homePage` 就是首页网页的地址。

## 二、光影TV 专属首页（已上线）

| 项目 | 内容 |
| --- | --- |
| 推荐地址（GitHub Pages） | `https://jxyang2025.github.io/oktv/` |
| 备用地址 | `https://guangying-tv-home.app.workbuddy.host/?sharecode=R22UOM2OHW` |
| 仓库内源文件 | `webhome-devkit/homepages/guangying-home.html` |
| 同源副本 | `output/光影TV-专属首页.html`、`github-pages/index.html` |

两个线上地址内容相同，任选其一即可；GitHub Pages 链接更短、更稳定，推荐优先使用。

## 三、在 App 中启用首页

1. 打开 App，进入 **设置 → 增强功能 → 站点注入**。
2. 点 **新增**，新增一条站点配置（WebHome 站点）。
   也可以点顶部的 **识别**，直接粘贴下面的 JSON 让 App 自动归类：
   ```json
   {
     "key": "guangying_home",
     "name": "光影TV首页",
     "type": 3,
     "api": "csp_Builtin",
     "homePage": "https://jxyang2025.github.io/oktv/"
   }
   ```
3. 保存后，在站点注入列表里找到「光影TV首页」，点条目上的 **首页** 按钮，把它设为当前主页。
4. 回到主界面即可看到首页。

> 字段说明：`key` 是站点唯一标识，`name` 是显示名称，`type: 3` 表示 WebHome，`api: "csp_Builtin"` 表示内置 CSP，`homePage` 就是网页地址。修改 `homePage` 即可换成你自己的首页。

## 四、首页功能一览

| 区域 | 用法 |
| --- | --- |
| 顶部搜索框 | 输入片名回车，调用 `fm.search(kw, { direct: true })` 直达原生搜索结果 |
| 快捷入口 | 「点播 / 直播 / 收藏 / 设置」分别打开对应的原生页面 |
| 最近观看 | 读取 `fm.history()`，点击可继续观看 |
| 链接播放 | 粘贴直链后调用 `fm.play(url)` 直接播放 |
| TMDB 热门推荐 | 横向卡片墙，点击卡片调用 `fm.search(标题, { direct: true })` 搜索 |
| Nostr 推荐 | 聚合社区推荐热度，超时自动回退 TMDB 数据 |

### TMDB 标题栏控件

- **榜单切换**：综合 / 电影 / 剧集，以及「今日 / 本周」。
- **换一批**：刷新当前榜单，随机翻页。
- **榜单切换**：在电影/剧集/综合间切换，缓存按「类型_时间窗_页码」隔离，不会串台。
- **设置 Key**：点标题栏的配置按钮，在首页直接填自己的 TMDB API Key；填完保存到 App 缓存（`fm.cache`），浏览器预览时存 `localStorage`。不填则用内置默认 Key。

## 五、本地预览与自建托管

- **浏览器直接打开** `webhome-devkit/homepages/guangying-home.html` 只能看静态样式：搜索、播放、最近观看等依赖 `fm` SDK，只有在 App 内才生效；浏览器里会自动降级为 `localStorage` 演示数据。
- **局域网测试**：在 HTML 所在目录运行 `python -m http.server 8000`，手机和电脑连同一 WiFi，把 `homePage` 填成 `http://<电脑IP>:8000/guangying-home.html`。
- **自建托管**：把 `webhome-devkit/homepages/guangying-home.html`（或 `github-pages/index.html`）上传到任意静态服务器，把得到的 `https://...` 地址填进 `homePage`。配置文件和 HTML 放在同一目录时，`homePage` 可写相对路径。

## 六、常见问题

- **App 里点「首页」没反应**：确认站点注入条目已启用、`homePage` 填的是完整可访问的 URL；保存后回到主页再进一次。
- **TMDB 推荐为空或报错**：在首页标题栏点设置按钮，换一个自己的 TMDB Key；或在浏览器先打开 `homePage` 地址确认网络可达。
- **浏览器打开首页没有搜索/播放功能**：正常，这些能力由 App 注入，浏览器里只有展示层。
- **想改首页内容**：编辑 `webhome-devkit/homepages/guangying-home.html`，重新托管（或更新 gh-pages 分支的 `index.html`）即可，App 不用重装。

## 七、配置速查

```json
{
  "key": "guangying_home",
  "name": "光影TV首页",
  "type": 3,
  "api": "csp_Builtin",
  "homePage": "https://jxyang2025.github.io/oktv/"
}
```

菜单路径：**设置 → 增强功能 → 站点注入 → 新增 → WebHome**，也可在顶部「识别」里直接粘贴上面的 JSON。保存后在站点列表点该条目的「首页」按钮。
