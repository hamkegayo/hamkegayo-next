import type { NextConfig } from "next";

const nextConfig: NextConfig = {
    async headers() {
        return [
            {
                // 같은 출처 이동에도 referrer 에 origin 만 남긴다 (#349).
                //  `/pay/<토큰>` 같은 식별자 주소에서 새 탭을 열면 Meta Pixel 이
                //  referrer 전체를 `rl` 로 수집하고, 덮어쓸 방법이 없다.
                //  클라이언트 이동으로 들어온 화면에도 적용되도록 전체에 건다.
                source: "/:path*",
                headers: [{ key: "Referrer-Policy", value: "strict-origin" }],
            },
            {
                // 서비스워커는 항상 새로 받게 한다 (#116).
                //  캐시되면 잘못 배포한 SW 를 고쳐 올려도 브라우저가 옛 파일을 계속
                //  쓴다. register() 의 updateViaCache: "none" 과 짝이다.
                source: "/sw.js",
                headers: [
                    {
                        key: "Cache-Control",
                        value: "no-cache, no-store, must-revalidate",
                    },
                    {
                        key: "Content-Type",
                        value: "application/javascript; charset=utf-8",
                    },
                ],
            },
        ];
    },
};

export default nextConfig;
