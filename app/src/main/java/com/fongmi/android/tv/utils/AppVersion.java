package com.fongmi.android.tv.utils;

import com.fongmi.android.tv.BuildConfig;

public final class AppVersion {

    private AppVersion() {
    }

    public static String fullName() {
        // 对外只显示语义版本，构建时间/Release 标签仅用于发布溯源，避免一包出现多个版本号。
        return stripPrefix(BuildConfig.VERSION_NAME);
    }

    public static boolean isCurrent(String name) {
        return stripPrefix(name).equals(stripPrefix(fullName()));
    }

    public static String stripPrefix(String value) {
        if (value == null) return "";
        value = value.trim();
        return value.startsWith("v") && value.length() > 1 && Character.isDigit(value.charAt(1)) ? value.substring(1) : value;
    }
}
