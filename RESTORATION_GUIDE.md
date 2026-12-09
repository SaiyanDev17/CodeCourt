# 🚀 CodeCourt — AWS Restoration & Redeployment Guide

> **Purpose:** This document is the complete playbook to redeploy CodeCourt on a **brand-new AWS account** from scratch. Everything that was running is documented here — infrastructure, secrets, services, and architecture — so you can restore it fully at any time.

---

## 📦 What Was Running (The Full Stack)

```
Internet
   │
   ▼
CloudFront CDN  ──── S3 (Frontend Static Assets)
   │
   ▼ /api/*
EC2 t3.micro (Docker Compose)
   ├── Caddy (reverse proxy + auto-HTTPS)
   ├── Next.js Frontend       :3000
   ├── Express.js Backend API :5000  ──── MongoDB Atlas
   ├── FastAPI AI Service     :8000  ──── Groq API
   ├── Redis                  :6379
   └── Judge Sandboxes (Docker-in-Docker, spawned on demand)
            ├── codecourt-judge-cpp
            └── codecourt-judge-python
   │
   ├── IAM Role → S3 (Test Cases bucket, no hardcoded keys)
   └── ECR (3 Docker image repos)

Lambda (AI Service — serverless alternative path)
   └── API Gateway HTTP API  → Lambda Function
```

---

## 🔑 Secrets & Environment Variables Needed

> Never commit these to Git. Collect all of these before starting deployment.

### Backend (`backend/.env`)

| Variable | Description | Where to Get |
|---|---|---|
| `MONGODB_URI` | MongoDB Atlas connection string | Atlas dashboard → Connect |
| `ACCESS_TOKEN_SECRET` | JWT access token secret (min 32 chars) | Generate: `openssl rand -hex 32` |
| `REFRESH_TOKEN_SECRET` | JWT refresh token secret (min 32 chars) | Generate: `openssl rand -hex 32` |
| `AWS_REGION` | AWS region (e.g. `us-east-1`) | Your chosen region |
| `S3_BUCKET_NAME` | Test cases S3 bucket name | From `terraform output s3_bucket_name` |
| `REDIS_URL` | Redis connection (internal) | `redis://redis:6379` (Docker Compose) |
| `AI_SERVICE_URL` | AI service URL (internal) | `http://ai-service:8000` (Docker Compose) |
| `FRONTEND_URL` | Frontend URL for CORS | CloudFront URL or EC2 IP |
| `NODE_ENV` | Environment | `production` |
| `PORT` | API port | `5000` |

### AI Service (`ai-service/.env`)

| Variable | Description | Where to Get |
|---|---|---|
| `GROQ_API_KEY` | Groq API key for LLM inference | https://console.groq.com |
| `EXPRESS_API_URL` | Backend API URL (internal) | `http://api:5000` (Docker Compose) |
| `PORT` | AI service port | `8000` |

### GitHub Actions Secrets (for CI/CD)

| Secret | Description |
|---|---|
| `GHCR_TOKEN` | GitHub Personal Access Token (write:packages scope) |
| `GROQ_API_KEY` | Groq key for AI service tests |
| `KUBECONFIG_OKE` | (Optional) base64-encoded kubeconfig for K8s deploy |

### Terraform Variables (`terraform/terraform.tfvars`)

| Variable | Description |
|---|---|
| `aws_region` | Target AWS region (e.g. `us-east-1`) |
| `environment` | `production` |
| `s3_bucket_name` | Globally unique name for test cases bucket |
| `frontend_bucket_name` | Globally unique name for frontend assets bucket |
| `lambda_function_name` | `codecourt-ai-service-lambda` |
| `allow_dummy_lambda` | `true` (unless deploying real AI Lambda) |
| `instance_type` | `t3.micro` (free tier) |
| `ssh_public_key` | Contents of your `~/.ssh/codecourt.pub` |
| `allowed_ssh_cidr` | Your IP: `curl ifconfig.me` → `YOUR_IP/32` |
| `domain_name` | Leave `""` for IP-only, or your domain |

---

## 🛠️ Prerequisites

Install these tools before starting:

```powershell
# 1. AWS CLI v2
# https://docs.aws.amazon.com/cli/latest/userguide/install-cliv2.html
aws --version  # should show aws-cli/2.x

# 2. Terraform >= 1.7.0
# https://developer.hashicorp.com/terraform/install
terraform -version

# 3. Docker Desktop (for local dev / building images)
docker --version

# 4. kubectl (optional, for Kubernetes path)
kubectl version --client

# 5. Node.js 20 (for frontend build)
node --version  # should show v20.x
```

---

## 🔧 Step-by-Step Restoration

### Phase 1 — AWS Account Setup

```bash
# Configure AWS CLI with new account credentials
aws configure
# Enter:
#   AWS Access Key ID:     (from IAM → Users → Security Credentials)
#   AWS Secret Access Key: (same)
#   Default region:        us-east-1  (or your preferred region)
#   Output format:         json

# Verify identity
aws sts get-caller-identity
```

---

### Phase 2 — SSH Key Pair

```bash
# Generate a new SSH key for the EC2 instance
ssh-keygen -t rsa -b 4096 -f ~/.ssh/codecourt -C "codecourt-ec2"

# View the public key (you'll paste this in terraform.tfvars)
cat ~/.ssh/codecourt.pub
```

---

### Phase 3 — Terraform Variables File

Create `terraform/terraform.tfvars` (copy and fill in your values):

```hcl
# terraform/terraform.tfvars

aws_region           = "us-east-1"           # your chosen region
environment          = "production"

# S3 — must be globally unique bucket names
s3_bucket_name       = "codecourt-test-cases-YOURNAME-2026"
frontend_bucket_name = "codecourt-frontend-YOURNAME-2026"

# Lambda
lambda_function_name = "codecourt-ai-service-lambda"
allow_dummy_lambda   = true    # set false only when real ECR image is ready
ai_service_image_uri = ""      # fill in after ECR push

# EC2
instance_type    = "t3.micro"
ssh_public_key   = "ssh-rsa AAAA..."    # paste your public key here
allowed_ssh_cidr = "YOUR_IP/32"         # run: curl ifconfig.me
domain_name      = ""                   # optional: "api.yourdomain.com"
```

---

### Phase 4 — Run Terraform

```bash
cd terraform/

# Initialize (downloads AWS provider)
terraform init

# Preview what will be created
terraform plan

# Deploy all infrastructure (~3-5 minutes)
terraform apply
# Type 'yes' when prompted
```

**Save the outputs** — you'll need them in later phases:

```bash
terraform output
# Example:
#   cloudfront_url          = "https://xxxx.cloudfront.net"
#   ec2_public_ip           = "X.X.X.X"
#   ec2_public_dns          = "ec2-X-X-X-X.compute-1.amazonaws.com"
#   ecr_repository_urls     = { codecourt-backend = "...", ... }
#   lambda_api_endpoint     = "https://xxxxx.execute-api.us-east-1.amazonaws.com/"
#   s3_bucket_name          = "codecourt-test-cases-..."
#   frontend_s3_bucket_name = "codecourt-frontend-..."
```

---

### Phase 5 — Configure Backend Environment File

```bash
cd backend/
cp .env.example .env

# Edit .env with your actual values:
# MONGODB_URI=mongodb+srv://user:pass@cluster.mongodb.net/codecourt
# ACCESS_TOKEN_SECRET=<run: openssl rand -hex 32>
# REFRESH_TOKEN_SECRET=<run: openssl rand -hex 32>
# AWS_REGION=us-east-1
# S3_BUCKET_NAME=<from: terraform output s3_bucket_name>
# AI_SERVICE_URL=http://ai-service:8000
# FRONTEND_URL=https://<cloudfront_url from terraform output>
# REDIS_URL=redis://redis:6379
# NODE_ENV=production
# PORT=5000
```

---

### Phase 6 — Configure AI Service Environment File

```bash
cd ai-service/
cp .env.example .env

# Edit .env:
# GROQ_API_KEY=gsk_xxxx
# EXPRESS_API_URL=http://api:5000
# PORT=8000
```

---

### Phase 7 — SSH Into EC2 and Monitor Boot

```bash
# Get your EC2 IP from terraform output
EC2_IP=$(terraform -chdir=terraform output -raw ec2_public_ip)

# SSH into the instance
ssh -i ~/.ssh/codecourt ec2-user@$EC2_IP

# The user-data script runs automatically on first boot.
# Monitor its progress:
sudo tail -f /var/log/cloud-init-output.log

# Wait until you see:
#   "CodeCourt deployment complete!"

# Check running containers:
docker compose -f /home/ec2-user/app/docker-compose.deploy.yml ps
```

> The EC2 user-data script automatically:
> 1. Installs Docker + Docker Compose + Buildx + Git
> 2. Clones the repo from `github.com/SaiyanDev17/CodeCourt`
> 3. Builds the C++ and Python judge sandbox images
> 4. Creates the Caddyfile (HTTP or HTTPS depending on `domain_name`)
> 5. Copies `.env.example` → `.env` for each service (placeholder values)
> 6. Starts the full stack via Docker Compose

---

### Phase 8 — Upload Real .env Files to EC2

The user-data only copies `.env.example` → `.env`. You need to push your real secrets:

```bash
EC2_IP=$(terraform -chdir=terraform output -raw ec2_public_ip)

# Upload backend .env
scp -i ~/.ssh/codecourt backend/.env ec2-user@$EC2_IP:/home/ec2-user/app/backend/.env

# Upload AI service .env
scp -i ~/.ssh/codecourt ai-service/.env ec2-user@$EC2_IP:/home/ec2-user/app/ai-service/.env

# Restart the stack to pick up new env vars
ssh -i ~/.ssh/codecourt ec2-user@$EC2_IP \
    "docker compose -f /home/ec2-user/app/docker-compose.deploy.yml up -d"
```

---

### Phase 9 — Upload Test Cases to S3

```bash
BUCKET=$(terraform -chdir=terraform output -raw s3_bucket_name)

# If you have test case files locally (re-upload them):
aws s3 sync ./test-cases/ s3://$BUCKET/ --region us-east-1
```

---

### Phase 10 — Build & Push Docker Images to ECR (Optional)

This is for the ECR-based deployment path. Skip if using the Docker Compose build-on-EC2 path:

```bash
AWS_ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
REGION="us-east-1"
REGISTRY="$AWS_ACCOUNT_ID.dkr.ecr.$REGION.amazonaws.com"

# Authenticate Docker to ECR
aws ecr get-login-password --region $REGION | \
    docker login --username AWS --password-stdin $REGISTRY

# Build and push backend image
docker build -t $REGISTRY/codecourt-backend:latest -f backend/docker/Dockerfile backend/
docker push $REGISTRY/codecourt-backend:latest

# Build and push judge image
docker build -t $REGISTRY/codecourt-judge:latest \
    -f backend/docker/judges/cpp/Dockerfile backend/docker/judges/cpp/
docker push $REGISTRY/codecourt-judge:latest

# Build and push AI service
docker build -t $REGISTRY/codecourt-ai-service:latest ai-service/
docker push $REGISTRY/codecourt-ai-service:latest
```

---

### Phase 11 — Update Hardcoded Account IDs

After deploying to a new account, update these files with your new AWS Account ID and resource URLs:

#### File: `backend/docker-compose.yml`
```yaml
# Replace:
#   501588780051.dkr.ecr.us-east-1.amazonaws.com/codecourt-backend:latest
# With:
#   YOUR_ACCOUNT_ID.dkr.ecr.us-east-1.amazonaws.com/codecourt-backend:latest
```

#### File: `backend/k8s/api-deployment.yaml`
```yaml
# Replace:
#   image: 501588780051.dkr.ecr.us-east-1.amazonaws.com/codecourt-backend:latest
# With:
#   image: YOUR_ACCOUNT_ID.dkr.ecr.us-east-1.amazonaws.com/codecourt-backend:latest
```

#### File: `backend/k8s/configmap.yaml`
```yaml
# Update with new terraform output values:
AI_SERVICE_URL: "https://YOUR_NEW_LAMBDA_ENDPOINT.execute-api.us-east-1.amazonaws.com"
FRONTEND_URL:   "https://YOUR_NEW_CLOUDFRONT_URL.cloudfront.net"
CORS_ORIGINS:   "http://localhost:3000,https://YOUR_NEW_CLOUDFRONT_URL.cloudfront.net"
S3_BUCKET_NAME: "your-new-test-cases-bucket-name"
AWS_REGION:     "us-east-1"
```

---

### Phase 12 — Verify the Deployment

```bash
EC2_IP=$(terraform -chdir=terraform output -raw ec2_public_ip)
CF_URL=$(terraform -chdir=terraform output -raw cloudfront_url)
LAMBDA_URL=$(terraform -chdir=terraform output -raw lambda_api_endpoint)

# API health check
curl http://$EC2_IP/api/health
# Expected: { "status": "ok" }

# CloudFront frontend
echo "Visit: $CF_URL"

# Lambda health check
curl $LAMBDA_URL
# Expected: 200 OK
```

---

## 🔄 Docker Compose Services (The Stack)

What runs on the EC2 instance:

| Service | Image | Port | Purpose |
|---|---|---|---|
| `caddy` | `caddy:2-alpine` | 80, 443 | Reverse proxy + auto-HTTPS (Let's Encrypt) |
| `api` | Built from `backend/docker/Dockerfile` | 5000 | Express.js REST API + Socket.io + BullMQ workers |
| `ai-service` | Built from `ai-service/Dockerfile` | 8000 | FastAPI AI hints service (Groq LLM) |
| `frontend` | Built from `frontend/Dockerfile` | 3000 | Next.js frontend |
| `redis` | `redis:alpine` | 6379 | Caching + BullMQ job queue |
| `judge-cpp` | Built locally at boot | (spawned by api) | C++ sandbox (Docker-in-Docker) |
| `judge-python` | Built locally at boot | (spawned by api) | Python sandbox (Docker-in-Docker) |

---

## 🏗️ Infrastructure Summary (Terraform Modules)

| Module | Resources Created | Purpose |
|---|---|---|
| `module.ec2` | VPC, Subnet, IGW, Route Table, Security Group, IAM Role + Profile, EC2 Instance | Main application server |
| `module.s3` | S3 Bucket (private) + versioning + public access block | Test case ZIP storage |
| `module.ecr` | 3 ECR repos: `backend`, `ai-service`, `judge` | Docker image registry |
| `module.lambda` | Lambda function + IAM role + API Gateway HTTP API + stage + route | Serverless AI service path |
| `module.cloudfront` | CloudFront distribution + S3 frontend bucket + OAC + bucket policy | Global CDN + `/api` reverse proxy |

---

## 🌐 API Endpoints Reference

| Module | Method | Endpoint |
|---|---|---|
| Health | GET | `/api/health` |
| Auth | POST | `/api/auth/register` |
| Auth | POST | `/api/auth/login` |
| Auth | POST | `/api/auth/refresh` |
| Auth | POST | `/api/auth/logout` |
| Problems | GET | `/api/problems/` |
| Problems | GET | `/api/problems/:slug` |
| Contests | GET | `/api/contests/` |
| Contests | GET | `/api/contests/:id` |
| Contests | GET | `/api/contests/:id/leaderboard` |
| Users | GET | `/api/users/:username` |
| Users | PUT | `/api/users/:id/role` |
| AI Agent | POST | `/api/agent/hint` |
| AI Agent | GET | `/api/agent/my-hints` |
| AI Agent | GET | `/api/agent/hint-count` |
| AI Agent | GET | `/api/agent/hints` |
| AI Agent | POST | `/api/agent/save-hint` |
| AI Agent | GET | `/api/agent/submissions` |

---

## 🗄️ External Services (Not on AWS)

These are **not managed by Terraform** — set them up separately:

| Service | Purpose | Free Tier |
|---|---|---|
| **MongoDB Atlas** | Primary database | M0 (512 MB) — free forever |
| **Groq API** | LLM inference for AI hints | Free tier available |
| **GitHub Actions** | CI/CD (build, test, deploy) | Free for public repos |
| **GitHub Container Registry** | Docker image storage (alternative to ECR) | Free for public repos |
| **Vercel** (optional) | Alternative frontend hosting | Free hobby tier |

---

## ⚡ Quick Restore Checklist

```
PREPARATION
  □ AWS account created and CLI configured (aws configure)
  □ SSH key generated: ssh-keygen -t rsa -b 4096 -f ~/.ssh/codecourt
  □ Secrets collected (MongoDB URI, Groq API key, JWT secrets)

INFRASTRUCTURE
  □ terraform/terraform.tfvars created with new account values
  □ terraform init
  □ terraform apply — no errors
  □ terraform output saved (EC2 IP, CloudFront URL, S3 names, Lambda URL)

CONFIGURATION
  □ backend/.env filled with real production secrets
  □ ai-service/.env filled with GROQ_API_KEY
  □ .env files uploaded to EC2 via scp
  □ Docker Compose stack restarted: docker compose up -d

VERIFICATION
  □ Health check passes: GET /api/health → 200 OK
  □ Frontend loads at CloudFront URL
  □ Code submission + judge works end-to-end

POST-DEPLOY UPDATES
  □ Test cases re-uploaded to new S3 bucket
  □ backend/k8s/configmap.yaml updated with new CloudFront + Lambda URLs
  □ backend/k8s/api-deployment.yaml updated with new ECR account ID
  □ backend/docker-compose.yml ECR URL updated with new account ID
  □ GitHub Actions secrets updated (GHCR_TOKEN, GROQ_API_KEY)
```

---

## 💰 Estimated AWS Costs

| Service | 12-Month Free Tier | After Free Tier |
|---|---|---|
| EC2 `t3.micro` | 750 hrs/month × 12 months | ~\$8/month |
| Elastic IP | Free when attached to running instance | \$0.005/hr if detached |
| S3 | 5 GB + 20K GET requests/month × 12 months | ~\$0.023/GB/month |
| CloudFront | 1 TB data transfer/month × 12 months | ~\$0.085/GB |
| ECR | 500 MB storage × 12 months | \$0.10/GB/month |
| Lambda | 1M requests + 400K GB-seconds **always free** | Negligible at low volume |
| API Gateway | 1M HTTP API calls/month × 12 months | \$1/M requests |
| **Total (Free Tier)** | **\$0/month** | **~\$10–15/month** |

> **Tip:** To maximise free tier, deploy to `us-east-1` and use one AWS account per 12-month cycle. Use this guide to migrate to a fresh account when the free period ends.
