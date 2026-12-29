# 职工考勤后端 — C++17 构建
# 依赖：g++（C++17）、libmysqlclient-dev、libargon2（运行时库）、libssl/libcrypto。
# 用法：make           生成 build/attendance-server 与 build/hash_password
#       make clean
#
# 头文件依赖：编译时用 -MMD -MP 生成 build/*.d，并由末尾 -include 载入，
# 修改任一头文件后 make 会自动重编所有包含它的 .o（避免 Config 等结构布局变更后残留旧对象）。

CXX      ?= g++
CXXFLAGS ?= -std=c++17 -O2 -Wall -Wextra -Wpedantic -pthread
DEPFLAGS := -MMD -MP
INCLUDES := -Isrc -Ithird_party -I/usr/include/mysql
LDFLAGS  := -pthread
LDLIBS   := -L/usr/lib/x86_64-linux-gnu -lmysqlclient -lcrypto

# libargon2 开发包不一定安装（只有运行时库 libargon2.so.1）；优先直接链接该库。
ARGON2_LIB := $(firstword $(wildcard /lib/x86_64-linux-gnu/libargon2.so.1 \
                                        /usr/lib/x86_64-linux-gnu/libargon2.so.1 \
                                        /usr/lib/aarch64-linux-gnu/libargon2.so.1))
ifeq ($(ARGON2_LIB),)
LDLIBS += -largon2
else
LDLIBS += $(ARGON2_LIB)
endif

BUILD_DIR := build
SERVER_SRCS := $(filter-out src/main.cpp,$(wildcard src/*.cpp))
SERVER_OBJS := $(patsubst src/%.cpp,$(BUILD_DIR)/%.o,$(SERVER_SRCS))
MAIN_OBJ    := $(BUILD_DIR)/main.o
TOOL_OBJS   := $(BUILD_DIR)/password.o $(BUILD_DIR)/util.o

.PHONY: all clean run

all: $(BUILD_DIR)/attendance-server $(BUILD_DIR)/hash_password

$(BUILD_DIR):
	@mkdir -p $(BUILD_DIR)

$(BUILD_DIR)/%.o: src/%.cpp | $(BUILD_DIR)
	$(CXX) $(CXXFLAGS) $(DEPFLAGS) $(INCLUDES) -c $< -o $@

$(BUILD_DIR)/attendance-server: $(SERVER_OBJS) $(MAIN_OBJ)
	$(CXX) $(LDFLAGS) $^ -o $@ $(LDLIBS)

$(BUILD_DIR)/tools_hash_password.o: tools/hash_password.cpp | $(BUILD_DIR)
	$(CXX) $(CXXFLAGS) $(DEPFLAGS) $(INCLUDES) -c $< -o $@

$(BUILD_DIR)/hash_password: $(BUILD_DIR)/tools_hash_password.o $(TOOL_OBJS)
	$(CXX) $(LDFLAGS) $^ -o $@ $(LDLIBS)

clean:
	rm -rf $(BUILD_DIR)

run: all
	./$(BUILD_DIR)/attendance-server

# 自动生成的头文件依赖（覆盖 server 与 hash_password 工具的所有目标文件）
-include $(wildcard $(BUILD_DIR)/*.d)
