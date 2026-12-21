package com.fongmi.android.tv.setting;

import com.fongmi.android.tv.bean.Site;

import java.util.Locale;

/**
 * Site-level resource type hint. A CSP site does not declare whether it serves
 * cloud-drive, magnet or direct links; this is a best-effort guess from the
 * site's name/api/ext/jar/homePage and is always overridable by the user.
 */
public enum SiteResourceType {
    AUTO("自动"),
    PAN("网盘"),
    MAGNET("磁力"),
    DIRECT("直链"),
    UNKNOWN("未知");

    private static final String[] MAGNET_WORDS = {
            "magnet:", "磁力", "ed2k", "电驴", "thunder://", "bt种子", "种子", "torrent"
    };
    private static final String[] PAN_WORDS = {
            "quark", "夸克", "aliyundrive", "alipan", "阿里云盘", "阿里", "115pan", "115网盘",
            "123pan", "123盘", "123684", "baidu", "百度网盘", "xunlei", "迅雷云", "tianyi",
            "天翼云", "drive.uc", "uc网盘", "139云", "移动云盘", "caiyun", "pan."
    };
    private static final String[] DIRECT_WORDS = {
            "直链", "直连", "在线播放", "在线资源"
    };

    private final String label;

    SiteResourceType(String label) {
        this.label = label;
    }

    public String label() {
        return label;
    }

    public static SiteResourceType detect(Site site) {
        if (site == null) return UNKNOWN;
        String text = (site.getName() + " " + site.getApi() + " " + site.getExt() + " "
                + site.getJar() + " " + site.getHomePage()).toLowerCase(Locale.ROOT);
        if (containsAny(text, MAGNET_WORDS)) return MAGNET;
        if (containsAny(text, PAN_WORDS)) return PAN;
        if (containsAny(text, DIRECT_WORDS)) return DIRECT;
        return UNKNOWN;
    }

    /** Resolve the effective type: an explicit user override wins, AUTO means re-detect. */
    public static SiteResourceType effective(String override, Site site) {
        if (override == null || override.isEmpty() || AUTO.name().equals(override)) return detect(site);
        try {
            return valueOf(override);
        } catch (Exception e) {
            return detect(site);
        }
    }

    private static boolean containsAny(String text, String[] words) {
        for (String word : words) if (text.contains(word)) return true;
        return false;
    }
}
