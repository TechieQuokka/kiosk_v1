# 🍽️ KIOSK — QR 기반 모바일 주문 시스템

> 시골 일반 음식점을 위한 QR 기반 모바일 주문 키오스크 시스템  
> IT 비친화적인 사장님도 쉽게 운영할 수 있도록 단순함과 직관성을 최우선으로 설계

---

## 목차

1. [서비스 개요](#1-서비스-개요)
2. [기술 스택](#2-기술-스택)
3. [시스템 구조](#3-시스템-구조)
4. [DB 스키마](#4-db-스키마)
5. [핵심 로직](#5-핵심-로직)
6. [API 목록](#6-api-목록)
7. [화면 구성](#7-화면-구성)
8. [로컬 개발 환경](#8-로컬-개발-환경)
9. [배포](#9-배포)
10. [비용 분석](#10-비용-분석)

---

## 1. 서비스 개요

### 기본 사용 흐름

```
손님이 테이블에 앉는다
→ QR코드를 스캔한다
→ 메뉴를 고른다
→ Toss로 카드 결제한다 (선불)
→ 음식을 먹고 간다
```

### 핵심 원칙
- **단순함** — 손님은 앱 설치 없이 QR 스캔만으로 주문
- **선불 결제** — 주문과 동시에 Toss 카드 결제
- **모바일 웹** — 별도 앱 없이 브라우저에서 동작

---

## 2. 기술 스택

| 영역 | 기술 |
|------|------|
| 프론트엔드 | HTML / JavaScript (모바일 최적화) |
| 백엔드 | TypeScript + Cloudflare Workers |
| DB | Cloudflare D1 (SQLite 기반) |
| 캐시 / 세션 | Cloudflare KV |
| 호스팅 | Cloudflare Pages |
| 결제 | Toss Payments API |
| 스케줄러 | Cloudflare Cron Trigger |

> ℹ️ 이미지 스토리지(R2)는 초기 설계에 포함되었으나 현재 버전에서는 제외됨. 추후 추가 가능.

---

## 3. 시스템 구조

```
kiosk_v1/
├── kiosk-backend-001/          ← Cloudflare Workers 백엔드
│   ├── src/
│   │   ├── index.ts            ← 메인 라우터
│   │   ├── types.ts            ← 타입 정의
│   │   ├── cron.ts             ← 세션 자동 정리
│   │   └── routes/
│   │       ├── menus.ts
│   │       ├── sessions.ts
│   │       ├── orders.ts
│   │       ├── payments.ts
│   │       ├── sse.ts
│   │       ├── sales.ts
│   │       ├── tables.ts
│   │       └── auth.ts
│   ├── schema.sql              ← DB 스키마
│   ├── .dev.vars               ← 로컬 환경변수 (git 제외)
│   └── wrangler.jsonc          ← Cloudflare 설정
│
└── kiosk-frontend-001/         ← 프론트엔드
    ├── customer.html           ← 고객 화면 (QR 진입)
    ├── serving.html            ← 서빙/주방 화면
    └── admin.html              ← 관리자 화면
```

---

## 4. DB 스키마

### tables — 매장 테이블
```sql
id             INTEGER PRIMARY KEY
table_number   INTEGER NOT NULL        -- 테이블 번호
qr_code_url    TEXT NOT NULL           -- QR코드 URL
status         TEXT DEFAULT 'available'-- available / occupied
```

### menus — 메뉴
```sql
id             INTEGER PRIMARY KEY
name           TEXT NOT NULL           -- 메뉴 이름
price          INTEGER NOT NULL        -- 가격
is_available   INTEGER DEFAULT 1       -- 품절 여부 (1: 판매중, 0: 품절)
display_order  INTEGER DEFAULT 0       -- 정렬 순서
```

### sessions — 테이블 세션 (24시간)
```sql
id             INTEGER PRIMARY KEY
table_id       INTEGER NOT NULL
created_at     TEXT NOT NULL
expires_at     TEXT NOT NULL           -- created_at + 24시간
```

### groups — 1분 윈도우 그룹
```sql
id                INTEGER PRIMARY KEY
session_id        INTEGER NOT NULL
created_at        TEXT NOT NULL
window_closed_at  TEXT NOT NULL        -- created_at + 1분
```

### user_tokens — 개인 식별
```sql
id             INTEGER PRIMARY KEY
session_id     INTEGER NOT NULL
group_id       INTEGER NOT NULL
joined_at      TEXT NOT NULL
color_hsl      TEXT NOT NULL           -- HSL 황금각 자동 배정 색상
device_type    TEXT NOT NULL           -- mobile / tablet / pc
```

### orders — 주문
```sql
id                INTEGER PRIMARY KEY
group_id          INTEGER              -- nullable (세션 삭제 후에도 유지)
user_token_id     INTEGER              -- nullable (세션 삭제 후에도 유지)
table_id          INTEGER NOT NULL
status            TEXT DEFAULT 'unpaid'-- unpaid / paid / preparing / served / done / cancelled
total_price       INTEGER NOT NULL
toss_payment_key  TEXT
payment_type      TEXT                 -- individual / combined
created_at        TEXT NOT NULL
```

### order_items — 주문 상세
```sql
id             INTEGER PRIMARY KEY
order_id       INTEGER NOT NULL
menu_id        INTEGER NOT NULL
quantity       INTEGER NOT NULL
unit_price     INTEGER NOT NULL        -- 주문 당시 단가 (가격 변동 대비)
```

### 데이터 보존 정책

**영구 보존** (절대 삭제 안 함)
- `orders`, `order_items` — 매출 데이터
- `tables`, `menus` — 운영 데이터

**주기적 정리** (Cron, 매일 새벽 3시)
```
1. user_tokens  → 만료된 session_id 기준 삭제
2. groups       → 만료된 session_id 기준 삭제
3. sessions     → expires_at 지난 것 삭제
4. KV 캐시      → 관련 세션 캐시 정리
```

---

## 5. 핵심 로직

### 세션 / 그룹 로직

```
QR 스캔 (table_id 포함)
→ 활성 세션 확인 (expires_at 이내)
  → 없으면: 새 세션 생성 (+ 24시간)
  → 있으면: 기존 세션 사용
→ 활성 그룹 확인 (window_closed_at 이내)
  → 없으면: 새 그룹 생성 (+ 1분)
  → 있으면: 기존 그룹 합류
→ HSL 황금각 색상 자동 배정
→ user_token 발급 → localStorage 저장
```

### HSL 황금각 색상 배정

```
H = (입장순서 N × 137.5) % 360
S = 70% (고정)
L = 55% (고정)

손님1 → H:   0° (빨강)
손님2 → H: 138° (초록)
손님3 → H: 275° (보라)
손님4 → H:  53° (노랑)
손님5 → H: 190° (청록)
```

### 주문 상태 흐름

```
unpaid → paid → preparing → served → done
                                   ↘ cancelled (관리자만)
```

### 결제 로직

| 구분 | 흐름 |
|------|------|
| 개별 결제 | 본인 주문 합산 → Toss 결제 → 본인 status: paid |
| 통합 결제 | KV 잠금 → 그룹 전체 합산 → Toss 결제 → 전원 status: paid → KV 해제 |

---

## 6. API 목록

| 분류 | 메서드 | 엔드포인트 | 설명 | 인증 |
|------|--------|-----------|------|------|
| 메뉴 | GET | `/api/menus` | 전체 조회 | - |
| 메뉴 | POST | `/api/menus` | 추가 | 관리자 |
| 메뉴 | PATCH | `/api/menus/:id` | 수정 / 품절처리 | 관리자 |
| 메뉴 | DELETE | `/api/menus/:id` | 삭제 | 관리자 |
| 테이블 | GET | `/api/tables` | 전체 조회 | - |
| 테이블 | POST | `/api/tables` | 추가 | 관리자 |
| 테이블 | DELETE | `/api/tables/:id` | 삭제 | 관리자 |
| 세션 | POST | `/api/sessions/scan` | QR 스캔 → 세션/그룹 배정 + 토큰 발급 | - |
| 세션 | GET | `/api/sessions/:id/group-members` | 그룹 멤버 조회 | - |
| 주문 | POST | `/api/orders` | 주문 생성 (품절 검증 포함) | - |
| 주문 | GET | `/api/orders/group/:groupId` | 그룹 주문 조회 | - |
| 주문 | GET | `/api/orders/table/:tableId` | 테이블 주문 조회 | - |
| 주문 | PATCH | `/api/orders/:id/status` | 주문 상태 변경 | - |
| 결제 | POST | `/api/payments/confirm` | Toss 결제 승인 | - |
| 결제 | POST | `/api/payments/webhook` | Toss 웹훅 수신 | - |
| 폴링 | GET | `/api/sse/serving?since=` | 서빙화면 폴링 (2초 간격) | - |
| 매출 | GET | `/api/sales/summary?from=&to=` | 기간별 매출 요약 | 관리자 |
| 매출 | GET | `/api/sales/by-table?from=&to=` | 테이블별 매출 | 관리자 |
| 매출 | GET | `/api/sales/by-menu?from=&to=` | 메뉴별 판매 순위 | 관리자 |
| 인증 | POST | `/api/auth/login` | 로그인 + JWT 발급 | - |
| 인증 | POST | `/api/auth/logout` | 로그아웃 | - |
| 인증 | GET | `/api/auth/verify` | 토큰 검증 | - |
| Cron | — | 매일 새벽 3시 | 만료 세션 자동 정리 | — |

---

## 7. 화면 구성

### customer.html — 고객 화면
- QR 스캔으로 진입, 세션/그룹 자동 배정
- 메뉴 리스트 (품절 표시)
- 실시간 그룹 멤버 표시 (HSL 색상 동그라미)
- 장바구니 (내 주문 + 그룹원 주문 실시간 반영)
- Toss 결제 위젯 (개별 / 전체 결제)

### serving.html — 서빙/주방 화면
- 로그인 없이 내부 URL로 접근
- 전체 테이블 현황 (새 주문 있는 테이블 빨간 강조)
- 테이블 터치 → 그룹별 주문 상세
- [준비중] / [서빙완료] 버튼
- 2초마다 폴링, 새 주문 감지 시 알림음 + 진동

### admin.html — 관리자 화면
- 로그인 (JWT, 24시간 세션)
- 대시보드: 오늘/이번달 매출 및 주문 수
- 매출 상세: 기간 필터, 테이블별, 메뉴별 순위
- 주문 내역: 테이블 필터, 최신순
- 메뉴 관리: 추가/수정/삭제/품절토글
- 테이블 관리: 추가/삭제/QR 생성 및 인쇄

---

## 8. 로컬 개발 환경

### 환경변수 설정 (`.dev.vars`)

```
TOSS_SECRET_KEY=test_sk_...
TOSS_CLIENT_KEY=test_ck_...
ADMIN_ID=admin
ADMIN_PASSWORD=pbkdf2:kiosk_salt_001:...   ← admin1234 해시값
JWT_SECRET=kiosk_jwt_secret_001
```

> `ADMIN_PASSWORD`는 평문이 아닌 `pbkdf2:salt:digest` 형식의 해시값이어야 함

### 실행

```bash
# 터미널 1 - 백엔드
cd kiosk-backend-001
npm run dev
# → http://localhost:8787

# 터미널 2 - 프론트엔드
cd kiosk-frontend-001
python3 -m http.server 3000
# → http://localhost:3000

# 고객 화면 접속
# http://localhost:3000/customer.html?table=1
```

---

## 9. 배포

### 백엔드 (Cloudflare Workers)

```bash
# 1. 리모트 DB 스키마 적용
npx wrangler d1 execute kiosk-db-001 --remote --file=src/schema.sql

# 2. 배포
npm run deploy

# 3. Secrets 설정
npx wrangler secret put TOSS_SECRET_KEY
npx wrangler secret put ADMIN_PASSWORD   ← pbkdf2 해시값으로 설정
npx wrangler secret put JWT_SECRET       ← openssl rand -base64 32
npx wrangler secret put ADMIN_ID
```

### 프론트엔드 (Cloudflare Pages)

```bash
cd kiosk-frontend-001

# API URL을 실제 Workers URL로 교체
sed -i "s|http://localhost:8787|https://<workers-url>|g" customer.html serving.html admin.html

# Pages 배포
npx wrangler pages project create kiosk-frontend-001
npx wrangler pages deploy . --project-name kiosk-frontend-001
```

### 배포 후 확인

| 화면 | URL |
|------|-----|
| 고객 | `https://kiosk-frontend-001.pages.dev/customer.html?table=1` |
| 서빙 | `https://kiosk-frontend-001.pages.dev/serving.html` |
| 관리자 | `https://kiosk-frontend-001.pages.dev/admin.html` |

---

## 10. 비용 분석

Cloudflare 무료티어 기준 (테이블 10개, 일 회전 5회 기준):

| 서비스 | 무료 한도 | 예상 사용량 (일) |
|--------|-----------|----------------|
| D1 읽기 | 500만 회 | 약 2,000회 |
| D1 쓰기 | 10만 회 | 약 500회 |
| KV 읽기 | 10만 회 | 약 1,000회 |
| KV 쓰기 | 1만 회 | 약 300회 |
| Workers 요청 | 10만 회 | 약 2,000회 |

**무료티어로 수년간 운영 가능**

### 매출 데이터 용량

```
하루 150건 주문 → 약 50KB
1년             → 약 18MB
10년            → 약 180MB
D1 무료 한도    → 5GB
```

매출 데이터 영구 보존에 전혀 문제 없음

---

## 향후 추가 가능한 기능

- **메뉴 이미지** — Cloudflare R2 연동 (`menus` 테이블에 `image_url` 컬럼 추가)
- **카테고리** — 메뉴 카테고리 분류
- **다국어** — 외국인 손님을 위한 메뉴 번역
